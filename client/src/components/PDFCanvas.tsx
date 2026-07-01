import {
  useEffect,
  useRef,
  useCallback,
  useState,
  forwardRef,
  useImperativeHandle,
} from 'react';
import { fabric } from 'fabric';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PDFDocument } from 'pdf-lib';
import { Tool, Calibration, StampConfig, LineStyle } from '../types';
import { formatMeasurement, pixelDistance } from '../utils/measurement';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js`;

const SCALE = 1.5;
const BG_TAG = '__pdfBg';
const MAX_HISTORY = 50;

interface PDFTextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  angle: number;    // radians from PDF transform — 0 = horizontal
  fontName: string; // raw PDF font name, used for bold/italic/family detection
}

// ─── Exported handle ──────────────────────────────────────────────────────────
export interface PDFCanvasHandle {
  buildExportPDF: () => Promise<{ pages: string[]; bytes: Uint8Array }>;
  saveCurrentPage: () => void;
  fitToPage: () => void;
  undo: () => void;
  redo: () => void;
  startCalibration: (cb: (px: number) => void) => void;
  insertSignature: (dataUrl: string) => void;
  getPageText: () => string;
  getAllPagesText: () => Promise<string>;
}

// ─── Props ────────────────────────────────────────────────────────────────────
interface Props {
  pdfUrl: string | null;
  tool: Tool;
  color: string;
  strokeWidth: number;
  fillShapes: boolean;
  lineStyle: LineStyle;
  fontSize: number;
  fontFamily: string;
  overlayOpacity: number;
  currentPage: number;
  zoom: number;
  calibration: Calibration | null;
  selectedStamp: StampConfig | null;
  onPageCountChange: (n: number) => void;
  onLoadingChange: (v: boolean) => void;
  onZoomChange: (z: number) => void;
  onTextSelected?: (fontFamily: string, fontSize: number) => void;
}

// ─── Context-menu item ────────────────────────────────────────────────────────
function CtxItem({
  label, shortcut, disabled, danger, onClick,
}: {
  label: string; shortcut?: string; disabled?: boolean; danger?: boolean; onClick: () => void;
}) {
  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      className={`
        flex items-center justify-between w-full px-3.5 py-[7px] text-[12px] text-left transition-colors
        ${disabled
          ? 'text-gray-600 cursor-not-allowed'
          : danger
            ? 'text-red-400 hover:bg-red-900/30 cursor-pointer'
            : 'text-gray-200 hover:bg-gray-700 cursor-pointer'
        }
      `}
    >
      <span>{label}</span>
      {shortcut && <span className="text-[10px] font-mono text-gray-600 ml-6">{shortcut}</span>}
    </button>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────
const PDFCanvas = forwardRef<PDFCanvasHandle, Props>((props, ref) => {
  const {
    pdfUrl, tool, color, strokeWidth, fillShapes, lineStyle,
    fontSize, fontFamily, overlayOpacity,
    currentPage, zoom, calibration, selectedStamp,
    onPageCountChange, onLoadingChange, onZoomChange, onTextSelected,
  } = props;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasElRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<fabric.Canvas | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);

  // Per-page annotation storage
  const annotationsRef = useRef<Record<number, object[]>>({});
  const currentPageRef = useRef(1);
  const pageDimsRef = useRef<{ w: number; h: number } | null>(null);
  const pdfTextItemsRef = useRef<PDFTextItem[]>([]);

  // Tool state refs (read in event handlers — avoids stale closures)
  const toolRef = useRef<Tool>(tool);
  const colorRef = useRef(color);
  const strokeWidthRef = useRef(strokeWidth);
  const fillShapesRef = useRef(fillShapes);
  const calibrationRef = useRef<Calibration | null>(calibration);
  const stampConfigRef = useRef<StampConfig | null>(selectedStamp);
  const lineStyleRef = useRef<LineStyle>(lineStyle);
  const fontSizeRef = useRef(fontSize);
  const fontFamilyRef = useRef(fontFamily);
  const overlayOpacityRef = useRef(overlayOpacity);

  const onTextSelectedRef = useRef(onTextSelected);
  useEffect(() => { onTextSelectedRef.current = onTextSelected; }, [onTextSelected]);

  // Helper: apply a color to a single canvas object respecting its type
  const applyColorToObj = useCallback((obj: fabric.Object, c: string) => {
    const t = obj.type;
    if (t === 'i-text' || t === 'text') {
      obj.set({ fill: c });
    } else if (t === 'group') {
      (obj as fabric.Group).getObjects().forEach((child) => applyColorToObj(child, c));
      (obj as fabric.Group).addWithUpdate();
    } else {
      if (obj.stroke && obj.stroke !== 'transparent') obj.set({ stroke: c });
      if (obj.fill && typeof obj.fill === 'string' && obj.fill !== 'transparent' && obj.fill !== '') obj.set({ fill: c });
    }
  }, []);

  // Sync refs — and also apply live changes to the current selection
  useEffect(() => { toolRef.current = tool; }, [tool]);

  // Live-update opacity of selected overlay objects when the slider moves
  useEffect(() => {
    overlayOpacityRef.current = overlayOpacity;
    const fc = fabricRef.current;
    if (!fc) return;
    let changed = false;
    fc.getActiveObjects().forEach((o) => {
      if ((o as unknown as Record<string, unknown>).__overlay) {
        o.set({ opacity: overlayOpacity });
        changed = true;
      }
    });
    if (changed) fc.renderAll();
  }, [overlayOpacity]);

  const isEditTxt = (o: fabric.Object) =>
    !!(o as unknown as Record<string, unknown>).__editTxt;

  useEffect(() => {
    colorRef.current = color;
    const fc = fabricRef.current;
    if (!fc) return;
    // In select mode, update selected objects; always update selected overlays
    const active = fc.getActiveObjects().filter(o => !isEditTxt(o));
    if (!active.length) return;
    active.forEach((o) => {
      if ((o as unknown as Record<string, unknown>).__overlay) {
        o.set({ fill: color });
      } else if (toolRef.current === 'select') {
        applyColorToObj(o, color);
      }
    });
    fc.requestRenderAll();
  }, [color, applyColorToObj]);

  useEffect(() => {
    strokeWidthRef.current = strokeWidth;
    const fc = fabricRef.current;
    if (!fc || toolRef.current !== 'select') return;
    const active = fc.getActiveObjects().filter(o => !isEditTxt(o));
    if (!active.length) return;
    active.forEach((o) => { if (o.stroke) o.set({ strokeWidth: strokeWidth }); });
    fc.requestRenderAll();
  }, [strokeWidth]);

  useEffect(() => {
    fontSizeRef.current = fontSize;
    const fc = fabricRef.current;
    if (!fc || toolRef.current !== 'select') return;
    const active = fc.getActiveObjects().filter(o => !isEditTxt(o));
    active.forEach((o) => { if (o.type === 'i-text' || o.type === 'text') (o as fabric.Text).set({ fontSize }); });
    if (active.length) fc.requestRenderAll();
  }, [fontSize]);

  useEffect(() => {
    fontFamilyRef.current = fontFamily;
    const fc = fabricRef.current;
    if (!fc || toolRef.current !== 'select') return;
    const active = fc.getActiveObjects().filter(o => !isEditTxt(o));
    active.forEach((o) => { if (o.type === 'i-text' || o.type === 'text') (o as fabric.Text).set({ fontFamily }); });
    if (active.length) fc.requestRenderAll();
  }, [fontFamily]);

  useEffect(() => { fillShapesRef.current = fillShapes; }, [fillShapes]);
  useEffect(() => { calibrationRef.current = calibration; }, [calibration]);
  useEffect(() => { stampConfigRef.current = selectedStamp; }, [selectedStamp]);
  useEffect(() => { lineStyleRef.current = lineStyle; }, [lineStyle]);

  // Drawing state
  const isDrawingRef = useRef(false);
  const startPtRef = useRef<{ x: number; y: number } | null>(null);
  const activeShapeRef = useRef<fabric.Object | null>(null);

  // Always-current canvas-space mouse position (used for paste-at-cursor)
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);

  // Pan state
  const panStartRef = useRef<{ x: number; y: number } | null>(null);
  const spaceHeldRef = useRef(false);

  // Measure state
  const measureStartRef = useRef<{ x: number; y: number } | null>(null);
  const measureMarkerRef = useRef<fabric.Object | null>(null);
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);

  // Dimension tool drag state
  const dimStartRef = useRef<{ x: number; y: number } | null>(null);
  const dimLastRef = useRef<{ x: number; y: number; shift: boolean } | null>(null);

  // Calibration state
  const isCalibrating = useRef(false);
  const calibCbRef = useRef<((px: number) => void) | null>(null);
  const calibPtsRef = useRef<{ x: number; y: number }[]>([]);
  const calibMarkersRef = useRef<fabric.Object[]>([]);

  // Count state
  const countRef = useRef(1);

  // Undo / redo
  const historyRef = useRef<object[][]>([]);
  const historyPosRef = useRef(-1);
  const isRestoringRef = useRef(false);
  const snapshotTimerRef = useRef<number | null>(null);

  // Stable fn refs (used in keyboard handler and useImperativeHandle)
  const undoFnRef = useRef<() => void>(() => {});
  const redoFnRef = useRef<() => void>(() => {});
  const copyFnRef   = useRef<() => void>(() => {});
  const cutFnRef    = useRef<() => void>(() => {});
  const pasteFnRef  = useRef<() => void>(() => {});
  const dupFnRef    = useRef<() => void>(() => {});
  const deleteFnRef = useRef<() => void>(() => {});

  // Clipboard: a cloned Fabric object (clone() preserves absolute canvas coords)
  const clipboardRef = useRef<fabric.Object | null>(null);

  // Context menu
  const [contextMenu, setContextMenu] = useState<{
    x: number; y: number; hasSelection: boolean; hasClipboard: boolean;
  } | null>(null);

  // ── Helpers ──────────────────────────────────────────────────────────────────
  const isBackground = (o: fabric.Object) =>
    !!(o as unknown as Record<string, unknown>)[BG_TAG];

  const getAnnotations = useCallback(() =>
    (fabricRef.current?.getObjects() ?? []).filter((o) => !isBackground(o)),
  []);

  const saveCurrentPage = useCallback(() => {
    annotationsRef.current[currentPageRef.current] =
      getAnnotations().map((o) => o.toObject(['id']));
  }, [getAnnotations]);

  // Right-click context menu — auto-selects the target object if not already selected
  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const fc = fabricRef.current;
    if (!fc) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rawX = e.clientX - rect.left;
    const rawY = e.clientY - rect.top;
    const target = fc.findTarget(e.nativeEvent as MouseEvent, false) ?? null;
    if (target && !isBackground(target) && !fc.getActiveObjects().includes(target)) {
      fc.setActiveObject(target);
      fc.requestRenderAll();
    }
    const hasSelection = fc.getActiveObjects().filter(o => !isBackground(o)).length > 0;
    setContextMenu({
      x: Math.max(0, Math.min(rawX, e.currentTarget.clientWidth  - 180)),
      y: Math.max(0, Math.min(rawY, e.currentTarget.clientHeight - 230)),
      hasSelection,
      hasClipboard: clipboardRef.current !== null,
    });
  }, []);

  // Close context menu when clicking outside of it
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [contextMenu]);

  // ── History ──────────────────────────────────────────────────────────────────
  const snapshot = useCallback(() => {
    if (isRestoringRef.current) return;
    const state = getAnnotations().map((o) => o.toObject(['id']));
    const h = historyRef.current.slice(0, historyPosRef.current + 1);
    h.push(state);
    if (h.length > MAX_HISTORY) h.shift();
    historyRef.current = h;
    historyPosRef.current = h.length - 1;
  }, [getAnnotations]);

  const debouncedSnapshot = useCallback(() => {
    if (snapshotTimerRef.current) clearTimeout(snapshotTimerRef.current);
    snapshotTimerRef.current = window.setTimeout(snapshot, 400);
  }, [snapshot]);

  const restoreHistory = useCallback((state: object[]) => {
    const fc = fabricRef.current;
    if (!fc) return;
    isRestoringRef.current = true;
    fc.renderOnAddRemove = false;
    getAnnotations().forEach((o) => fc.remove(o));
    if (state.length === 0) {
      fc.renderOnAddRemove = true;
      fc.renderAll();
      isRestoringRef.current = false;
      return;
    }
    fabric.util.enlivenObjects(
      state,
      (objs: fabric.Object[]) => {
        objs.forEach((o) => fc.add(o));
        fc.renderOnAddRemove = true;
        fc.renderAll();
        isRestoringRef.current = false;
      },
      'fabric'
    );
  }, [getAnnotations]);

  // ── Measure rubber-band ───────────────────────────────────────────────────────
  const drawRubberband = useCallback((
    start: { x: number; y: number },
    cur: { x: number; y: number }
  ) => {
    const fc = fabricRef.current;
    if (!fc) return;
    const ctx = (fc as unknown as Record<string, unknown>).contextTop as CanvasRenderingContext2D;
    const upper = (fc as unknown as Record<string, unknown>).upperCanvasEl as HTMLCanvasElement;
    if (!ctx || !upper) return;

    // Save Fabric's context state, work in raw physical-pixel space, then restore
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, upper.width, upper.height);

    const dpr = window.devicePixelRatio || 1;
    const vpt = fc.viewportTransform || [1, 0, 0, 1, 0, 0];
    const zoom = vpt[0];

    const x1 = (start.x * zoom + vpt[4]) * dpr;
    const y1 = (start.y * zoom + vpt[5]) * dpr;
    const x2 = (cur.x  * zoom + vpt[4]) * dpr;
    const y2 = (cur.y  * zoom + vpt[5]) * dpr;

    const ls = lineStyleRef.current;
    const sw = Math.max(1, strokeWidthRef.current) * zoom * dpr;
    const dash = ls === 'dashed' ? [8 * zoom * dpr, 5 * zoom * dpr]
               : ls === 'dotted' ? [2 * zoom * dpr, 5 * zoom * dpr]
               : [];

    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = colorRef.current;
    ctx.lineWidth = sw;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    const cal = calibrationRef.current;
    if (cal && cal.unit !== 'px') {
      const pxDist = pixelDistance(start.x, start.y, cur.x, cur.y);
      const label = formatMeasurement(pxDist, cal);
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const fs = 12 * dpr;
      ctx.font = `bold ${fs}px Arial`;
      const tw = ctx.measureText(label).width;
      const pad = 5 * dpr;
      const bw = tw + pad * 2;
      const bh = fs + pad * 2;
      ctx.fillStyle = 'rgba(15,23,42,0.88)';
      ctx.fillRect(mx - bw / 2, my - bh / 2, bw, bh);
      ctx.fillStyle = '#38bdf8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, mx, my);
    }

    ctx.restore();
  }, []);

  const clearRubberband = useCallback(() => {
    const fc = fabricRef.current;
    if (!fc) return;
    const ctx = (fc as unknown as Record<string, unknown>).contextTop as CanvasRenderingContext2D;
    const upper = (fc as unknown as Record<string, unknown>).upperCanvasEl as HTMLCanvasElement;
    if (ctx && upper) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, upper.width, upper.height);
      ctx.restore();
    }
  }, []);

  // ── Dimension tool rubber-band ────────────────────────────────────────────────
  // Draws a temporary preview on contextTop during a dimension drag.
  // Shift-held snaps to the nearest cardinal axis.
  const drawDimensionRubberband = useCallback((
    start: { x: number; y: number },
    cur: { x: number; y: number },
    shift: boolean,
  ) => {
    const fc = fabricRef.current;
    if (!fc) return;
    const ctx = (fc as unknown as Record<string, unknown>).contextTop as CanvasRenderingContext2D;
    const upper = (fc as unknown as Record<string, unknown>).upperCanvasEl as HTMLCanvasElement;
    if (!ctx || !upper) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, upper.width, upper.height);

    const dpr = window.devicePixelRatio || 1;
    const vpt = fc.viewportTransform || [1, 0, 0, 1, 0, 0];
    const zoom = vpt[0];

    let ex = cur.x, ey = cur.y;
    if (shift) {
      const dx = cur.x - start.x, dy = cur.y - start.y;
      if (Math.abs(dx) >= Math.abs(dy)) ey = start.y;
      else ex = start.x;
    }

    const x1 = (start.x * zoom + vpt[4]) * dpr;
    const y1 = (start.y * zoom + vpt[5]) * dpr;
    const x2 = (ex  * zoom + vpt[4]) * dpr;
    const y2 = (ey  * zoom + vpt[5]) * dpr;
    const dist = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
    if (dist < 2) { ctx.restore(); return; }

    const ux = (x2 - x1) / dist, uy = (y2 - y1) / dist;
    const px = -uy, py = ux; // perpendicular unit
    const tick = 9 * dpr;
    const c = colorRef.current;

    ctx.strokeStyle = c;
    ctx.fillStyle = c;
    ctx.lineWidth = 1.5 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);

    // Main dimension line
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Extension tick marks at each end (perpendicular)
    for (const [cx, cy] of [[x1, y1], [x2, y2]] as [number, number][]) {
      ctx.beginPath();
      ctx.moveTo(cx + px * tick, cy + py * tick);
      ctx.lineTo(cx - px * tick, cy - py * tick);
      ctx.stroke();
    }

    // Arrow heads
    const as = 8 * dpr; // arrow size
    const angleRad = Math.atan2(uy, ux);
    for (const [cx, cy, dir] of [[x1, y1, -1], [x2, y2, 1]] as [number, number, number][]) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angleRad);
      ctx.beginPath();
      ctx.moveTo(dir * as, 0);
      ctx.lineTo(0, as * 0.4);
      ctx.lineTo(0, -as * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Label at midpoint
    const cal = calibrationRef.current;
    const pxDist = pixelDistance(start.x, start.y, ex, ey);
    const label = (cal && cal.unit !== 'px') ? formatMeasurement(pxDist, cal) : `${Math.round(pxDist)}`;
    const mx = (x1 + x2) / 2 - py * 14 * dpr;
    const my = (y1 + y2) / 2 - px * 14 * dpr;
    const fs = 12 * dpr;
    ctx.font = `bold ${fs}px Arial`;
    const tw = ctx.measureText(label).width;
    const pad = 4 * dpr;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(mx - tw / 2 - pad, my - fs / 2 - pad, tw + pad * 2, fs + pad * 2);
    ctx.fillStyle = c;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, mx, my);

    ctx.restore();
  }, []);

  // ── Dimension line factory ────────────────────────────────────────────────────
  // Returns [lineGroup, labelIText] — separate objects so the label is
  // independently moveable and double-clickable for editing.
  const createDimensionLineAnnotation = useCallback((
    x1: number, y1: number,
    x2: number, y2: number,
    label: string,
  ): fabric.Object[] => {
    const c = colorRef.current;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / len, uy = dy / len;
    const px = -uy, py = ux; // perpendicular
    const tick = 9;
    const angleDeg = Math.atan2(dy, dx) * 180 / Math.PI;

    const mainLine = new fabric.Line([x1, y1, x2, y2], {
      stroke: c, strokeWidth: 1.5, strokeUniform: true,
    });

    // Tick marks at each end (perpendicular)
    const tick1 = new fabric.Line(
      [x1 + px * tick, y1 + py * tick, x1 - px * tick, y1 - py * tick],
      { stroke: c, strokeWidth: 1.5, strokeUniform: true }
    );
    const tick2 = new fabric.Line(
      [x2 + px * tick, y2 + py * tick, x2 - px * tick, y2 - py * tick],
      { stroke: c, strokeWidth: 1.5, strokeUniform: true }
    );

    // Arrow heads pointing outward at each endpoint
    const arrowSize = 8;
    const arrow1 = new fabric.Triangle({
      left: x1, top: y1,
      width: arrowSize, height: arrowSize,
      fill: c, originX: 'center', originY: 'center',
      angle: angleDeg + 270, // points away from center (outward at start)
    });
    const arrow2 = new fabric.Triangle({
      left: x2, top: y2,
      width: arrowSize, height: arrowSize,
      fill: c, originX: 'center', originY: 'center',
      angle: angleDeg + 90, // points away from center (outward at end)
    });

    const lineGroup = new fabric.Group([mainLine, tick1, tick2, arrow1, arrow2], {
      selectable: true, evented: true,
      hasControls: false, hasBorders: true,
    });
    (lineGroup as unknown as Record<string, unknown>).__dimLine = true;

    // Label offset above/left of center
    let ta = angleDeg;
    if (ta > 90) ta -= 180;
    if (ta < -90) ta += 180;
    let offX = px * 14, offY = py * 14;
    if (offY > 0) { offX = -offX; offY = -offY; } // keep label above the line

    const labelObj = new fabric.IText(label || '?', {
      left: (x1 + x2) / 2 + offX,
      top:  (y1 + y2) / 2 + offY,
      fontSize: 13, fill: c,
      fontFamily: 'Arial', fontWeight: 'bold',
      originX: 'center', originY: 'center',
      angle: ta,
      backgroundColor: 'rgba(255,255,255,0.92)',
      padding: 5,
      selectable: true, evented: true,
      hasControls: false, hasBorders: true,
      borderColor: c, editingBorderColor: c,
    });
    (labelObj as unknown as Record<string, unknown>).__dimLabel = true;

    return [lineGroup, labelObj];
  }, []);

  // ── Measure/distance annotation factory ───────────────────────────────────────
  // Returns [lineGroup, labelIText?] — two independent canvas objects so the
  // label can be moved and edited separately from the measurement line.
  const createDimensionAnnotation = useCallback((
    x1: number, y1: number,
    x2: number, y2: number,
    label: string
  ): fabric.Object[] => {
    const c = colorRef.current;
    const angleDeg = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;

    const mainLine = new fabric.Line([x1, y1, x2, y2], {
      stroke: c, strokeWidth: 1.5, strokeUniform: true,
      strokeDashArray: [8, 5], opacity: 0.55,
    });
    const dot1 = new fabric.Circle({
      left: x1, top: y1, radius: 4,
      fill: c, stroke: 'white', strokeWidth: 1,
      originX: 'center', originY: 'center', opacity: 0.7,
    });
    const dot2 = new fabric.Circle({
      left: x2, top: y2, radius: 4,
      fill: c, stroke: 'white', strokeWidth: 1,
      originX: 'center', originY: 'center', opacity: 0.7,
    });

    const lineGroup = new fabric.Group([mainLine, dot1, dot2], {
      selectable: true, evented: true,
      hasControls: false, hasBorders: true,
    });
    (lineGroup as unknown as Record<string, unknown>).__measurePx = pixelDistance(x1, y1, x2, y2);

    const result: fabric.Object[] = [lineGroup];

    if (label) {
      let ta = angleDeg;
      if (ta > 90) ta -= 180;
      if (ta < -90) ta += 180;

      let perpX = Math.sin(angleDeg * Math.PI / 180) * 16;
      let perpY = -Math.cos(angleDeg * Math.PI / 180) * 16;
      if (perpY > 0) { perpX = -perpX; perpY = -perpY; }

      const labelX = (x1 + x2) / 2 + perpX;
      const labelY = (y1 + y2) / 2 + perpY;

      // IText: natively editable (double-click in select mode) and independently moveable
      const labelObj = new fabric.IText(label, {
        left: labelX, top: labelY,
        fontSize: 13, fill: c,
        fontFamily: 'Arial', fontWeight: 'bold',
        originX: 'center', originY: 'center',
        angle: ta,
        backgroundColor: 'rgba(255,255,255,0.92)',
        padding: 5,
        selectable: true, evented: true,
        hasControls: false, hasBorders: true,
        borderColor: c, editingBorderColor: c,
      });
      (labelObj as unknown as Record<string, unknown>).__measureLabel = true;
      result.push(labelObj);
    }

    return result;
  }, []);

  // ── Stamp factory ─────────────────────────────────────────────────────────────
  const createStamp = useCallback((x: number, y: number, cfg: StampConfig): fabric.Group => {
    const fontSize = 20;
    const padding = 10;
    const letterSpacing = 3;
    const approxW = cfg.label.length * (fontSize * 0.65 + letterSpacing / 2) + padding * 2;
    const h = fontSize + padding * 2;

    const bg = new fabric.Rect({
      width: approxW, height: h,
      fill: cfg.bgColor,
      stroke: cfg.borderColor,
      strokeWidth: 2.5,
      rx: 3, ry: 3,
      originX: 'center', originY: 'center',
    });

    const txt = new fabric.Text(cfg.label, {
      fontSize, fill: cfg.textColor,
      fontFamily: 'Arial', fontWeight: '900',
      charSpacing: letterSpacing * 100,
      originX: 'center', originY: 'center',
    });

    return new fabric.Group([bg, txt], {
      left: x, top: y, originX: 'center', originY: 'center',
    });
  }, []);

  // ── PDF background ────────────────────────────────────────────────────────────
  const setPDFBackground = useCallback((dataUrl: string, w: number, h: number) => {
    const fc = fabricRef.current;
    if (!fc) return;
    fc.getObjects().filter(isBackground).forEach((o) => fc.remove(o));
    fabric.Image.fromURL(dataUrl, (img) => {
      (img as unknown as Record<string, unknown>)[BG_TAG] = true;
      img.set({
        left: 0, top: 0, width: w, height: h,
        selectable: false, evented: false,
        hasBorders: false, hasControls: false,
        lockMovementX: true, lockMovementY: true,
      });
      fc.add(img);
      fc.sendToBack(img);
      fc.renderAll();
    });
  }, []);

  // ── Render PDF page ───────────────────────────────────────────────────────────
  const renderPage = useCallback(async (pageNum: number) => {
    const fc = fabricRef.current;
    const doc = pdfDocRef.current;
    if (!fc || !doc) return;
    onLoadingChange(true);
    try {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: SCALE });

      const offscreen = document.createElement('canvas');
      offscreen.width = viewport.width;
      offscreen.height = viewport.height;
      await page.render({ canvasContext: offscreen.getContext('2d')!, viewport }).promise;

      pageDimsRef.current = { w: viewport.width, h: viewport.height };

      // Fit page into the visible wrapper area
      const wrapper = wrapperRef.current;
      if (wrapper && wrapper.clientWidth > 0) {
        const z = Math.max(0.05, Math.min(
          (wrapper.clientWidth - 32) / viewport.width,
          (wrapper.clientHeight - 32) / viewport.height
        ));
        const ox = (wrapper.clientWidth - viewport.width * z) / 2;
        const oy = Math.max(16, (wrapper.clientHeight - viewport.height * z) / 2);
        fc.setViewportTransform([z, 0, 0, z, ox, oy]);
        onZoomChange(z);
      } else {
        fc.setViewportTransform([1, 0, 0, 1, 0, 0]);
      }

      getAnnotations().forEach((o) => fc.remove(o));
      fc.discardActiveObject();

      setPDFBackground(offscreen.toDataURL('image/jpeg', 0.92), viewport.width, viewport.height);

      // Extract text items so the edittext tool can hit-test them
      try {
        const textContent = await page.getTextContent();
        const pdfItems: PDFTextItem[] = [];
        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const ti = item as { str: string; transform: number[]; width: number; fontName?: string };
          if (!ti.str.trim()) continue;
          const [px, py] = viewport.convertToViewportPoint(ti.transform[4], ti.transform[5]);
          const fsCanvas = Math.max(6, Math.sqrt(ti.transform[0] ** 2 + ti.transform[1] ** 2) * viewport.scale);
          const angle = Math.atan2(ti.transform[1], ti.transform[0]);
          pdfItems.push({
            str: ti.str,
            x: px,
            y: py - fsCanvas * 0.85,
            w: Math.max(10, ti.width * viewport.scale),
            h: fsCanvas * 1.1,
            fontSize: Math.round(fsCanvas),
            angle,
            fontName: ti.fontName ?? '',
          });
        }
        pdfTextItemsRef.current = pdfItems;
      } catch { pdfTextItemsRef.current = []; }

      const saved = annotationsRef.current[pageNum] ?? [];
      if (saved.length > 0) {
        fabric.util.enlivenObjects(
          saved,
          (objs: fabric.Object[]) => {
            objs.forEach((o) => fc.add(o));
            fc.renderAll();
            setTimeout(snapshot, 100);
          },
          'fabric'
        );
      } else {
        setTimeout(snapshot, 100);
      }
    } finally {
      onLoadingChange(false);
    }
  }, [getAnnotations, onLoadingChange, onZoomChange, setPDFBackground, snapshot]);

  // ── Main init effect (runs once) ──────────────────────────────────────────────
  useEffect(() => {
    if (!canvasElRef.current || !wrapperRef.current) return;

    const wrapper = wrapperRef.current;
    const fc = new fabric.Canvas(canvasElRef.current, {
      backgroundColor: '#374151',
      selection: true,
      preserveObjectStacking: true,
      enableRetinaScaling: true,
      width: wrapper.clientWidth || 800,
      height: wrapper.clientHeight || 600,
    });
    fabricRef.current = fc;

    // Keep canvas filling the wrapper when the window is resized
    const ro = new ResizeObserver(() => {
      if (!wrapper.clientWidth) return;
      fc.setWidth(wrapper.clientWidth);
      fc.setHeight(wrapper.clientHeight);
      fc.renderAll();
    });
    ro.observe(wrapper);

    // ── History listeners ──────────────────────────────────────────────────────
    fc.on('object:modified', () => debouncedSnapshot());

    // Redraw rubber-bands after each canvas render (keeps them visible after zoom/scroll)
    fc.on('after:render', () => {
      if (measureStartRef.current && lastCursorRef.current) {
        drawRubberband(measureStartRef.current, lastCursorRef.current);
      }
      if (dimStartRef.current && dimLastRef.current) {
        const d = dimLastRef.current;
        drawDimensionRubberband(dimStartRef.current, d, d.shift);
      }
    });

    // Double-click a measurement/dimension label to edit it
    fc.on('mouse:dblclick', (opt) => {
      const target = opt.target;
      if (!target) return;
      const rec = target as unknown as Record<string, unknown>;
      if (rec.__measureLabel || rec.__dimLabel) {
        fc.setActiveObject(target);
        (target as fabric.IText).enterEditing();
        fc.requestRenderAll();
      }
    });

    // ── Sync toolbar when a text object is selected ───────────────────────────
    const syncTextSelection = (obj: fabric.Object | null) => {
      if (!obj) return;
      if ((obj as unknown as Record<string, unknown>).__editTxt) return;
      if (obj.type === 'i-text' || obj.type === 'text') {
        const t = obj as fabric.Text;
        onTextSelectedRef.current?.(
          (t.fontFamily as string) || 'Arial',
          (t.fontSize as number) || 14,
        );
      }
    };
    fc.on('selection:created', (e) => syncTextSelection(e.selected?.[0] ?? null));
    fc.on('selection:updated', (e) => syncTextSelection(e.selected?.[0] ?? null));

    // ── Scroll-wheel zoom (correct Fabric viewport approach) ───────────────────
    fc.on('mouse:wheel', (opt) => {
      const e = opt.e as WheelEvent;
      e.preventDefault();
      e.stopPropagation();

      if (e.ctrlKey || e.metaKey) {
        // Ctrl+scroll / pinch → zoom toward cursor
        let z = fc.getZoom();
        z *= 0.999 ** e.deltaY;
        z = Math.max(0.1, Math.min(8, z));
        fc.zoomToPoint(new fabric.Point(e.offsetX, e.offsetY), z);
        onZoomChange(z);
      } else {
        // Plain scroll → pan (horizontal + vertical)
        const vpt = fc.viewportTransform!;
        vpt[4] -= e.deltaX;
        vpt[5] -= e.deltaY;
        fc.requestRenderAll();
      }
    });

    // ── Mouse Down ─────────────────────────────────────────────────────────────
    const onMouseDown = (e: fabric.IEvent<MouseEvent>) => {
      const me = e.e;
      const t = toolRef.current;

      // Right-click is handled by the contextmenu event on the wrapper div
      if (me.button === 2) return;
      // Any left/middle click closes the context menu
      setContextMenu(null);

      // Middle-mouse or Space — pan
      if (me.button === 1 || spaceHeldRef.current) {
        panStartRef.current = { x: me.clientX, y: me.clientY };
        fc.setCursor('grabbing');
        return;
      }
      if (t === 'pan') {
        panStartRef.current = { x: me.clientX, y: me.clientY };
        fc.setCursor('grabbing');
        return;
      }
      if (t === 'select') return;

      const ptr = fc.getPointer(me);

      // ── Calibration mode (highest priority) ───────────────────────────────
      if (isCalibrating.current) {
        calibPtsRef.current.push({ x: ptr.x, y: ptr.y });
        const marker = new fabric.Circle({
          left: ptr.x, top: ptr.y, radius: 5,
          fill: '#f43f5e', stroke: 'white', strokeWidth: 1.5,
          originX: 'center', originY: 'center',
          selectable: false, evented: false,
        });
        (marker as unknown as Record<string, unknown>).__calibMarker = true;
        fc.add(marker);
        calibMarkersRef.current.push(marker);
        fc.renderAll();

        if (calibPtsRef.current.length === 2) {
          const [p1, p2] = calibPtsRef.current;
          const px = pixelDistance(p1.x, p1.y, p2.x, p2.y);
          calibMarkersRef.current.forEach((m) => fc.remove(m));
          calibMarkersRef.current = [];
          calibPtsRef.current = [];
          isCalibrating.current = false;
          fc.renderAll();
          calibCbRef.current?.(px);
          calibCbRef.current = null;
        }
        return;
      }

      // ── Per-tool handling ─────────────────────────────────────────────────
      switch (t) {
        case 'eraser': {
          const target = fc.findTarget(me, false);
          if (target && !isBackground(target)) {
            fc.remove(target);
            fc.renderAll();
            snapshot();
          }
          break;
        }

        case 'text': {
          const txt = new fabric.IText('Text', {
            left: ptr.x, top: ptr.y,
            fontSize: fontSizeRef.current, fill: colorRef.current,
            fontFamily: fontFamilyRef.current,
            backgroundColor: 'rgba(255,255,255,0.95)',
            padding: 4, editable: true,
          });
          fc.add(txt);
          fc.setActiveObject(txt);
          txt.enterEditing();
          txt.selectAll();
          fc.renderAll();
          txt.on('editing:exited', () => snapshot());
          break;
        }

        case 'measure': {
          if (!measureStartRef.current) {
            // First click — set start
            measureStartRef.current = { x: ptr.x, y: ptr.y };
            const dot = new fabric.Circle({
              left: ptr.x, top: ptr.y, radius: 4,
              fill: '#38bdf8', stroke: 'white', strokeWidth: 1,
              originX: 'center', originY: 'center',
              selectable: false, evented: false,
            });
            (dot as unknown as Record<string, unknown>).__measureDot = true;
            fc.add(dot);
            measureMarkerRef.current = dot;
            fc.renderAll();
          } else {
            // Second click — finalize
            const start = measureStartRef.current;
            const px = pixelDistance(start.x, start.y, ptr.x, ptr.y);
            if (px > 4) {
              const cal = calibrationRef.current;
              // Only show a label when a real-world unit has been calibrated;
              // never show raw pixel counts on the final annotation.
              const label = (cal && cal.unit !== 'px') ? formatMeasurement(px, cal) : '';
              const objs = createDimensionAnnotation(start.x, start.y, ptr.x, ptr.y, label);
              objs.forEach(o => fc.add(o));
            }
            if (measureMarkerRef.current) fc.remove(measureMarkerRef.current);
            measureStartRef.current = null;
            measureMarkerRef.current = null;
            lastCursorRef.current = null;
            clearRubberband();
            fc.renderAll();
            snapshot();
          }
          break;
        }

        case 'count': {
          const n = countRef.current++;
          const r = 13;
          const dot = new fabric.Circle({
            radius: r, fill: colorRef.current,
            stroke: 'white', strokeWidth: 1.5,
            originX: 'center', originY: 'center',
          });
          const num = new fabric.Text(String(n), {
            fontSize: 13, fill: 'white',
            fontWeight: 'bold', fontFamily: 'Arial',
            originX: 'center', originY: 'center',
          });
          const group = new fabric.Group([dot, num], {
            left: ptr.x, top: ptr.y,
            originX: 'center', originY: 'center',
          });
          fc.add(group);
          fc.renderAll();
          snapshot();
          break;
        }

        case 'stamp': {
          const cfg = stampConfigRef.current;
          if (!cfg) return;
          const stamp = createStamp(ptr.x, ptr.y, cfg);
          fc.add(stamp);
          fc.setActiveObject(stamp);
          fc.renderAll();
          snapshot();
          break;
        }

        case 'edittext': {
          // Re-enter an existing edittext IText if clicked
          const clicked = fc.findTarget(me, false);
          if (clicked && (clicked as unknown as Record<string, unknown>).__editTxt) {
            fc.setActiveObject(clicked);
            (clicked as fabric.IText).enterEditing();
            fc.renderAll();
            break;
          }

          const pad = 4;
          const allItems = pdfTextItemsRef.current;

          // Collect horizontally-adjacent items on the same baseline.
          // Gap threshold of 2× font size keeps words in a column together
          // Group items on the same baseline AND same text orientation.
          // Angle filter prevents rotated stamps (e.g. "MØTEREFERAT" at 90°) from
          // merging with horizontal text that happens to share the same y.
          //
          // Gap logic: "block boundary" = gap >= 3× the minimum gap on the line.
          // Special case: with only 2 items there is only one gap, so the relative
          // threshold always exceeds it. In that case return just the primary item
          // to avoid merging adjacent table cells.
          const getLineGroup = (primary: (typeof allItems)[0]): (typeof allItems) => {
            const sameY = allItems
              .filter(it =>
                Math.abs(it.y - primary.y) < primary.h * 0.35 &&
                Math.abs(it.angle - primary.angle) < 0.3
              )
              .sort((a, b) => a.x - b.x);

            if (sameY.length <= 1) return sameY;
            // 2 items = one gap = can't distinguish word gap from cell separator
            if (sameY.length === 2) return [primary];

            const idx = sameY.indexOf(primary);
            if (idx === -1) return [primary];

            let minGap = primary.fontSize * 0.3;
            for (let i = 1; i < sameY.length; i++) {
              const g = sameY[i].x - (sameY[i - 1].x + sameY[i - 1].w);
              if (g > 0) minGap = Math.min(minGap, g);
            }
            const threshold = Math.max(minGap * 4, primary.fontSize * 0.5);

            let start = idx, end = idx;
            for (let i = idx - 1; i >= 0; i--) {
              if (sameY[i + 1].x - (sameY[i].x + sameY[i].w) > threshold) break;
              start = i;
            }
            for (let i = idx + 1; i < sameY.length; i++) {
              if (sameY[i].x - (sameY[i - 1].x + sameY[i - 1].w) > threshold) break;
              end = i;
            }
            return sameY.slice(start, end + 1);
          };

          // Sample the background to decide whether to use white or black text.
          // We no longer use the sampled colour for the cover fill — averaging
          // text pixels into the background always produces a grayish artefact.
          const sampleTextColor = (x: number, y: number, w: number, h: number): string => {
            try {
              const lc = (fc as unknown as Record<string, unknown>).lowerCanvasEl as HTMLCanvasElement;
              const ctx2 = lc.getContext('2d');
              if (!ctx2) return '#000000';
              const vpt = fc.viewportTransform ?? [1,0,0,1,0,0];
              const zoom = vpt[0];
              const dpr  = window.devicePixelRatio || 1;
              const sx = Math.max(0, Math.round((x * zoom + vpt[4]) * dpr));
              const sy = Math.max(0, Math.round((y * zoom + vpt[5]) * dpr));
              const sw = Math.min(Math.max(1, Math.round(w * zoom * dpr)), lc.width  - sx);
              const sh = Math.min(Math.max(1, Math.round(h * zoom * dpr)), lc.height - sy);
              if (sw < 1 || sh < 1) return '#000000';
              const d = ctx2.getImageData(sx, sy, sw, sh).data;
              let r = 0, g = 0, b = 0;
              const n = d.length / 4;
              for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i+1]; b += d[i+2]; }
              const lum = (0.299*(r/n) + 0.587*(g/n) + 0.114*(b/n)) / 255;
              return lum < 0.45 ? '#ffffff' : '#000000';
            } catch { return '#000000'; }
          };

          // Derive font properties from the raw PDF font name.
          const parseFontProps = (fontName: string): {
            fontWeight: string;
            fontStyle: '' | 'normal' | 'italic' | 'oblique';
            fontFamily: string;
          } => ({
            fontWeight: /bold/i.test(fontName) ? 'bold' : 'normal',
            fontStyle:  /italic|oblique/i.test(fontName) ? 'italic' : 'normal',
            fontFamily: /times|roman/i.test(fontName)  ? 'Times New Roman, serif'
                      : /courier|mono/i.test(fontName) ? 'Courier New, monospace'
                      : 'Arial, sans-serif',
          });

          // Build and activate a single IText covering the given group of PDF items.
          // Enter / Tab in capture phase navigate to the next line automatically.
          const launchEdit = (items: (typeof allItems), cursorIdx?: number) => {
            if (!items.length) return;

            let text = '';
            for (let i = 0; i < items.length; i++) {
              if (i > 0) {
                const gap = items[i].x - (items[i - 1].x + items[i - 1].w);
                if (gap > items[0].fontSize * 0.3) text += ' ';
              }
              // Strip embedded newlines — they would make IText wrap to multiple
              // visual lines while the cover rect only covers one line height
              text += items[i].str.replace(/[\n\r]+/g, ' ');
            }

            const minX = Math.min(...items.map(it => it.x));
            const maxX = Math.max(...items.map(it => it.x + it.w));
            const minY = Math.min(...items.map(it => it.y));
            const maxH = Math.max(...items.map(it => it.h));
            const fs   = Math.max(12, items[0].fontSize);
            const { fontWeight, fontStyle, fontFamily } = parseFontProps(items[0].fontName);

            // Determine text colour from background luminance.
            // Cover fill is always white — sampling the fill is unreliable because
            // dark text pixels drag the average toward gray.
            const textFill = sampleTextColor(minX, minY, maxX - minX, maxH);
            const originalText = text.trimEnd();

            const cover = new fabric.Rect({
              left: minX - pad, top: minY - pad,
              width: (maxX - minX) + pad * 2, height: maxH + pad * 2,
              fill: '#ffffff',
              opacity: 0,  // invisible while editing — revealed on editing:exited
              stroke: 'transparent', strokeWidth: 0,
              selectable: false, evented: false,
            });

            // Add cover first so itext renders on top of it
            fc.add(cover);

            const itext = new fabric.IText(originalText, {
              left: minX - pad, top: minY - pad,
              fontSize: fs,
              fill: textFill,
              fontWeight, fontStyle, fontFamily,
              // Near-transparent white bg suppresses the double-text bleed-through
              // while editing without showing as a visible box on white backgrounds.
              backgroundColor: 'rgba(255,255,255,0.88)',
              selectionColor: 'rgba(100,150,255,0.3)',
              padding: pad,
              editable: true, selectable: true, evented: true,
              hasControls: false, hasBorders: false,
              lockMovementX: true, lockMovementY: true,
            });
            (itext as unknown as Record<string, unknown>).__editTxt = true;

            fc.add(itext);
            fc.setActiveObject(itext);
            itext.enterEditing();
            if (cursorIdx !== undefined) {
              const idx = Math.max(0, Math.min(cursorIdx, itext.text?.length ?? 0));
              itext.selectionStart = idx;
              itext.selectionEnd = idx;
              const internal = itext as unknown as { _fireSelectionChanged: () => void; _updateTextarea: () => void };
              internal._fireSelectionChanged();
              internal._updateTextarea();
            }
            fc.renderAll();

            // Find the leftmost connected group on the next/previous line,
            // keeping the same text orientation as the current group.
            const lineBottom = minY + maxH;
            const groupAngle = items[0].angle;
            const getNextGroup = (): (typeof allItems) | null => {
              const below = allItems.filter(it =>
                it.y > lineBottom + 2 &&
                Math.abs(it.angle - groupAngle) < 0.3
              );
              if (!below.length) return null;
              const nextY = Math.min(...below.map(it => it.y));
              const nextLine = below
                .filter(it => Math.abs(it.y - nextY) < maxH * 0.35)
                .sort((a, b) => a.x - b.x);
              return nextLine.length ? getLineGroup(nextLine[0]) : null;
            };
            const getPrevGroup = (): (typeof allItems) | null => {
              const above = allItems.filter(it =>
                it.y < minY - 2 &&
                Math.abs(it.angle - groupAngle) < 0.3
              );
              if (!above.length) return null;
              const prevY = Math.max(...above.map(it => it.y));
              const prevLine = above
                .filter(it => Math.abs(it.y - prevY) < maxH * 0.35)
                .sort((a, b) => a.x - b.x);
              return prevLine.length ? getLineGroup(prevLine[0]) : null;
            };

            // Capture-phase: intercept navigation keys before Fabric's hidden textarea sees
            // them, so the tool behaves like Word — Enter/Tab/Down advance to the next PDF
            // line, Up goes back to the previous one, and Left/Right wrap into the adjacent
            // line once the cursor is at the start/end of the current one. Modified arrow
            // presses (shift/ctrl/alt/meta) are left alone so native in-line selection and
            // word-jumping still work.
            const onNav = (e: KeyboardEvent) => {
              if (!itext.isEditing) return;

              if (e.key === 'Enter' || e.key === 'Tab') {
                e.stopPropagation();
                e.preventDefault();
                itext.exitEditing();
                const next = getNextGroup();
                if (next) setTimeout(() => launchEdit(next), 0);
                return;
              }

              if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;

              const sStart = itext.selectionStart ?? 0;
              const sEnd = itext.selectionEnd ?? 0;
              const textLen = (itext.text ?? '').length;

              if (e.key === 'ArrowDown') {
                const next = getNextGroup();
                if (!next) return;
                e.stopPropagation();
                e.preventDefault();
                itext.exitEditing();
                setTimeout(() => launchEdit(next, sStart), 0);
              } else if (e.key === 'ArrowUp') {
                const prev = getPrevGroup();
                if (!prev) return;
                e.stopPropagation();
                e.preventDefault();
                itext.exitEditing();
                setTimeout(() => launchEdit(prev, sStart), 0);
              } else if (e.key === 'ArrowRight' && sStart === sEnd && sStart === textLen) {
                const next = getNextGroup();
                if (!next) return;
                e.stopPropagation();
                e.preventDefault();
                itext.exitEditing();
                setTimeout(() => launchEdit(next, 0), 0);
              } else if (e.key === 'ArrowLeft' && sStart === sEnd && sStart === 0) {
                const prev = getPrevGroup();
                if (!prev) return;
                e.stopPropagation();
                e.preventDefault();
                itext.exitEditing();
                setTimeout(() => launchEdit(prev, Number.MAX_SAFE_INTEGER), 0);
              }
            };
            window.addEventListener('keydown', onNav, true);

            itext.on('editing:exited', () => {
              window.removeEventListener('keydown', onNav, true);
              if ((itext.text ?? '') !== originalText) {
                // Text was changed — reveal cover to hide the original PDF text
                cover.set({ opacity: 1 });
              } else {
                // Nothing typed — remove both objects, leave PDF unchanged
                fc.remove(cover);
                fc.remove(itext);
              }
              fc.discardActiveObject();
              fc.renderAll();
              snapshot();
            });
          };

          const hit = allItems.find((item) =>
            Math.abs(item.angle) < 0.3 &&   // skip rotated text (stamps, sideways labels)
            ptr.x >= item.x - 6 && ptr.x <= item.x + item.w + 6 &&
            ptr.y >= item.y - 6 && ptr.y <= item.y + item.h + 6
          );

          if (hit) {
            launchEdit(getLineGroup(hit));
          } else {
            // No PDF text under cursor — create a blank text box at click position
            const itext = new fabric.IText('', {
              left: ptr.x - pad, top: ptr.y - pad,
              fontSize: Math.max(12, fontSizeRef.current),
              fill: '#000000', fontFamily: fontFamilyRef.current,
              backgroundColor: '#ffffff', padding: pad,
              editable: true, selectable: true, evented: true,
              hasControls: false, hasBorders: true,
              lockMovementX: true, lockMovementY: true,
            });
            (itext as unknown as Record<string, unknown>).__editTxt = true;
            fc.add(itext);
            fc.setActiveObject(itext);
            itext.enterEditing();
            fc.renderAll();
            itext.on('editing:exited', () => {
              fc.discardActiveObject();
              fc.renderAll();
              snapshot();
            });
          }
          break;
        }

        case 'dimension': {
          // Start of drag — record start point, no canvas object yet
          dimStartRef.current = { x: ptr.x, y: ptr.y };
          break;
        }

        default: {
          // Shape tools: line, arrow, rect, circle, highlight
          isDrawingRef.current = true;
          startPtRef.current = { x: ptr.x, y: ptr.y };
          fc.selection = false;

          const ls = lineStyleRef.current;
          const dashArray = ls === 'dashed' ? [12, 6] : ls === 'dotted' ? [3, 6] : undefined;

          const common = {
            left: ptr.x, top: ptr.y,
            stroke: colorRef.current,
            strokeWidth: strokeWidthRef.current,
            fill: fillShapesRef.current ? colorRef.current : 'transparent',
            selectable: false, evented: false,
            strokeUniform: true,
            ...(dashArray ? { strokeDashArray: dashArray } : {}),
          };

          let shape: fabric.Object | null = null;
          if (t === 'rect') shape = new fabric.Rect({ ...common, width: 1, height: 1 });
          else if (t === 'overlay') {
            shape = new fabric.Rect({
              left: ptr.x, top: ptr.y,
              width: 1, height: 1,
              fill: colorRef.current,
              opacity: overlayOpacityRef.current,
              stroke: 'transparent', strokeWidth: 0,
              selectable: false, evented: false,
            });
            (shape as unknown as Record<string, unknown>).__overlay = true;
          } else if (t === 'circle') shape = new fabric.Ellipse({ ...common, rx: 1, ry: 1 });
          else if (t === 'line' || t === 'arrow') {
            shape = new fabric.Line([ptr.x, ptr.y, ptr.x, ptr.y], {
              stroke: colorRef.current,
              strokeWidth: strokeWidthRef.current,
              strokeUniform: true,
              selectable: false, evented: false,
              ...(dashArray ? { strokeDashArray: dashArray } : {}),
            });
          }

          if (shape) {
            activeShapeRef.current = shape;
            fc.add(shape);
          }
          break;
        }
      }
    };

    // ── Mouse Move ─────────────────────────────────────────────────────────────
    const onMouseMove = (e: fabric.IEvent<MouseEvent>) => {
      const me = e.e;

      // Always track canvas-space cursor position (used by paste-at-cursor)
      lastMousePosRef.current = fc.getPointer(me);

      // Pan
      if (panStartRef.current) {
        const vpt = fc.viewportTransform!;
        vpt[4] += me.clientX - panStartRef.current.x;
        vpt[5] += me.clientY - panStartRef.current.y;
        fc.requestRenderAll();
        panStartRef.current = { x: me.clientX, y: me.clientY };
        return;
      }

      // Measure rubber-band
      if (measureStartRef.current) {
        const ptr = fc.getPointer(me);
        lastCursorRef.current = ptr;
        drawRubberband(measureStartRef.current, ptr);
        return;
      }

      // Dimension rubber-band
      if (dimStartRef.current) {
        const ptr = fc.getPointer(me);
        dimLastRef.current = { x: ptr.x, y: ptr.y, shift: me.shiftKey };
        drawDimensionRubberband(dimStartRef.current, ptr, me.shiftKey);
        return;
      }

      if (!isDrawingRef.current || !startPtRef.current || !activeShapeRef.current) return;
      const ptr = fc.getPointer(me);
      const { x: sx, y: sy } = startPtRef.current;
      const shape = activeShapeRef.current;
      const t = toolRef.current;

      if (t === 'rect' || t === 'overlay') {
        (shape as fabric.Rect).set({
          left: Math.min(sx, ptr.x), top: Math.min(sy, ptr.y),
          width: Math.abs(ptr.x - sx), height: Math.abs(ptr.y - sy),
        });
      } else if (t === 'circle') {
        (shape as fabric.Ellipse).set({
          left: Math.min(sx, ptr.x), top: Math.min(sy, ptr.y),
          rx: Math.max(1, Math.abs(ptr.x - sx) / 2),
          ry: Math.max(1, Math.abs(ptr.y - sy) / 2),
        });
      } else if (t === 'line' || t === 'arrow') {
        (shape as fabric.Line).set({ x2: ptr.x, y2: ptr.y });
      }

      shape.setCoords();
      fc.renderAll();
    };

    // ── Mouse Up ───────────────────────────────────────────────────────────────
    const onMouseUp = (_e: fabric.IEvent<MouseEvent>) => {
      if (panStartRef.current) {
        panStartRef.current = null;
        if (toolRef.current === 'pan' || spaceHeldRef.current) fc.setCursor('grab');
        else fc.defaultCursor = 'default';
        return;
      }

      // Finalize dimension drag
      if (dimStartRef.current) {
        const start = dimStartRef.current;
        const last  = dimLastRef.current;
        dimStartRef.current = null;
        dimLastRef.current = null;
        clearRubberband();
        if (last) {
          let ex = last.x, ey = last.y;
          if (last.shift) {
            const dx = last.x - start.x, dy = last.y - start.y;
            if (Math.abs(dx) >= Math.abs(dy)) ey = start.y;
            else ex = start.x;
          }
          const px = pixelDistance(start.x, start.y, ex, ey);
          if (px > 6) {
            const cal = calibrationRef.current;
            const label = (cal && cal.unit !== 'px')
              ? formatMeasurement(px, cal)
              : `${Math.round(px)}`;
            const objs = createDimensionLineAnnotation(start.x, start.y, ex, ey, label);
            objs.forEach(o => fc.add(o));
            fc.renderAll();
            snapshot();
          }
        }
        return;
      }

      if (!isDrawingRef.current) return;
      isDrawingRef.current = false;
      const t = toolRef.current;
      const shape = activeShapeRef.current;

      if (shape) {
        if (t === 'overlay') {
          // Overlay gets resize handles so the user can fine-tune after drawing
          shape.set({ selectable: true, evented: true, hasControls: true, hasBorders: true });
          fc.setActiveObject(shape);
        } else if (t === 'arrow') {
          const line = shape as fabric.Line;
          const x1 = line.get('x1') as number, y1 = line.get('y1') as number;
          const x2 = line.get('x2') as number, y2 = line.get('y2') as number;
          fc.remove(line);
          const angleDeg = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
          const sw = strokeWidthRef.current;
          const arrowLine = new fabric.Line([x1, y1, x2, y2], {
            stroke: colorRef.current, strokeWidth: sw, strokeUniform: true,
          });
          const head = new fabric.Triangle({
            left: x2, top: y2, originX: 'center', originY: 'center',
            width: Math.max(12, sw * 5), height: Math.max(12, sw * 5),
            fill: colorRef.current, angle: angleDeg + 90,
          });
          const arrow = new fabric.Group([arrowLine, head]);
          fc.add(arrow);
          fc.setActiveObject(arrow);
        } else {
          shape.set({ selectable: true, evented: true });
          fc.setActiveObject(shape);
        }
        fc.renderAll();
        snapshot();
      }

      activeShapeRef.current = null;
      startPtRef.current = null;
      if (toolRef.current === 'select') fc.selection = true;
    };

    // ── Keyboard ───────────────────────────────────────────────────────────────
    const onKeyDown = (e: KeyboardEvent) => {
      // Don't steal shortcuts when the user is typing in a page DOM input/textarea
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      const activeObj = fc.getActiveObject();
      const isTextEditing = activeObj instanceof fabric.IText && (activeObj as fabric.IText).isEditing;

      // Ctrl+C/X/V/D — copy / cut / paste / duplicate (skip while editing IText)
      if ((e.ctrlKey || e.metaKey) && !isTextEditing) {
        const k = e.key.toLowerCase();
        if (k === 'c') { e.preventDefault(); copyFnRef.current(); return; }
        if (k === 'x') { e.preventDefault(); cutFnRef.current();  return; }
        if (k === 'v') { e.preventDefault(); pasteFnRef.current(); return; }
        if (k === 'd') { e.preventDefault(); dupFnRef.current();   return; }
      }

      // Ctrl+Z  undo, Ctrl+Y / Ctrl+Shift+Z redo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoFnRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        redoFnRef.current();
        return;
      }

      // Space → temporary pan
      if (e.code === 'Space') {
        const active = fc.getActiveObject();
        if (active instanceof fabric.IText && active.isEditing) return;
        spaceHeldRef.current = true;
        fc.defaultCursor = 'grab';
        fc.setCursor('grab');
      }

      // Delete / Backspace
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const active = fc.getActiveObject();
        if (active instanceof fabric.IText && active.isEditing) return;
        if (document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
        fc.getActiveObjects().filter((o) => !isBackground(o)).forEach((o) => fc.remove(o));
        fc.discardActiveObject();
        fc.renderAll();
        snapshot();
        return;
      }

      // Escape → close context menu / cancel pending operations
      if (e.key === 'Escape') {
        setContextMenu(null);
        if (isCalibrating.current) {
          isCalibrating.current = false;
          calibMarkersRef.current.forEach((m) => fc.remove(m));
          calibMarkersRef.current = [];
          calibPtsRef.current = [];
          calibCbRef.current = null;
          fc.renderAll();
        }
        if (measureStartRef.current) {
          if (measureMarkerRef.current) fc.remove(measureMarkerRef.current);
          measureStartRef.current = null;
          measureMarkerRef.current = null;
          lastCursorRef.current = null;
          clearRubberband();
          fc.renderAll();
        }
        if (dimStartRef.current) {
          dimStartRef.current = null;
          dimLastRef.current = null;
          clearRubberband();
          fc.renderAll();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
        fc.defaultCursor = 'default';
        fc.setCursor('default');
      }
    };

    // Wire up undo/redo fn refs (callable from keyboard + exposed handle)
    const undo = () => {
      if (historyPosRef.current <= 0) return;
      historyPosRef.current--;
      restoreHistory(historyRef.current[historyPosRef.current] ?? []);
    };
    const redo = () => {
      if (historyPosRef.current >= historyRef.current.length - 1) return;
      historyPosRef.current++;
      restoreHistory(historyRef.current[historyPosRef.current]);
    };
    undoFnRef.current = undo;
    redoFnRef.current = redo;

    // ── Copy / Cut / Paste / Duplicate / Delete ────────────────────────────────
    // Using Fabric's clone() ensures objects in an ActiveSelection get their
    // absolute canvas coordinates, not coordinates relative to the group center.
    const EXTRA_PROPS = ['__overlay','__dimLine','__dimLabel','__measurePx','__measureLabel','__editTxt'];

    // Adds a cloned object (or ActiveSelection) to the canvas and selects it.
    // If targetPos is supplied, the object's center is moved to that canvas point.
    const commitPaste = (cloned: fabric.Object, targetPos?: { x: number; y: number }) => {
      fc.discardActiveObject();
      cloned.set({ evented: true });
      if (targetPos) {
        // getCenterPoint() works without the object being on a canvas
        const cp = cloned.getCenterPoint();
        cloned.set({
          left: (cloned.left ?? 0) + (targetPos.x - cp.x),
          top:  (cloned.top  ?? 0) + (targetPos.y - cp.y),
        });
      }
      if (cloned.type === 'activeSelection') {
        const asel = cloned as fabric.ActiveSelection;
        asel.canvas = fc;
        asel.forEachObject((o: fabric.Object) => fc.add(o));
        asel.setCoords();
      } else {
        fc.add(cloned);
      }
      fc.setActiveObject(cloned);
      fc.requestRenderAll();
      snapshot();
    };

    const copyFn = () => {
      const active = fc.getActiveObject();
      if (!active || isBackground(active)) return;
      active.clone((cloned: fabric.Object) => {
        clipboardRef.current = cloned;
      }, EXTRA_PROPS);
    };

    const cutFn = () => {
      const active = fc.getActiveObject();
      if (!active || isBackground(active)) return;
      active.clone((cloned: fabric.Object) => {
        clipboardRef.current = cloned;
        fc.getActiveObjects().filter(o => !isBackground(o)).forEach(o => fc.remove(o));
        fc.discardActiveObject();
        fc.renderAll();
        snapshot();
      }, EXTRA_PROPS);
    };

    const pasteFn = () => {
      if (!clipboardRef.current) return;
      clipboardRef.current.clone((cloned: fabric.Object) => {
        // Paste centred on the canvas-space mouse cursor; fall back to +20 offset
        const pos = lastMousePosRef.current ?? undefined;
        if (!pos) {
          cloned.set({ left: (cloned.left ?? 0) + 20, top: (cloned.top ?? 0) + 20 });
        }
        commitPaste(cloned, pos);
      }, EXTRA_PROPS);
    };

    const dupFn = () => {
      const active = fc.getActiveObject();
      if (!active || isBackground(active)) return;
      active.clone((cloned: fabric.Object) => {
        // Duplicate stays near the original with a visible offset
        cloned.set({ left: (cloned.left ?? 0) + 20, top: (cloned.top ?? 0) + 20 });
        commitPaste(cloned);
      }, EXTRA_PROPS);
    };

    const deleteFn = () => {
      fc.getActiveObjects().filter(o => !isBackground(o)).forEach(o => fc.remove(o));
      fc.discardActiveObject();
      fc.renderAll();
      snapshot();
    };

    copyFnRef.current   = copyFn;
    cutFnRef.current    = cutFn;
    pasteFnRef.current  = pasteFn;
    dupFnRef.current    = dupFn;
    deleteFnRef.current = deleteFn;

    fc.on('mouse:down', onMouseDown);
    fc.on('mouse:move', onMouseMove);
    fc.on('mouse:up', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      ro.disconnect();
      fc.dispose();
      fabricRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Tool / pen mode effect ────────────────────────────────────────────────────
  useEffect(() => {
    const fc = fabricRef.current;
    if (!fc) return;

    fc.isDrawingMode = false;

    const isSelectMode = tool === 'select';
    fc.selection = isSelectMode;
    fc.defaultCursor = tool === 'pan' ? 'grab' : 'default';

    fc.forEachObject((o) => {
      if (isBackground(o)) return;
      const rec = o as unknown as Record<string, unknown>;
      if (rec.__editTxt) return; // edittext objects manage their own state
      const isMeasureObj = !!(rec.__measurePx || rec.__measureLabel);
      const isDimObj     = !!(rec.__dimLine || rec.__dimLabel);
      const isOverlayObj = !!rec.__overlay;
      o.evented = isSelectMode || isMeasureObj || isDimObj || isOverlayObj;
      o.selectable = isSelectMode || isMeasureObj || isDimObj || isOverlayObj;
    });

    // Cancel pending measure when switching away
    if (tool !== 'measure' && measureStartRef.current) {
      if (measureMarkerRef.current) fc.remove(measureMarkerRef.current);
      measureStartRef.current = null;
      measureMarkerRef.current = null;
      lastCursorRef.current = null;
      clearRubberband();
    }

    // Cancel pending dimension drag when switching away
    if (tool !== 'dimension' && dimStartRef.current) {
      dimStartRef.current = null;
      dimLastRef.current = null;
      clearRubberband();
    }

    // Reset count when switching away from count tool
    if (tool !== 'count') countRef.current = 1;

    fc.renderAll();
  }, [tool, color, strokeWidth, clearRubberband]);

  // ── External zoom (buttons) — zoom toward the visible center of the wrapper ────
  useEffect(() => {
    const fc = fabricRef.current;
    if (!fc) return;
    if (Math.abs(fc.getZoom() - zoom) < 0.001) return;
    if (!pageDimsRef.current) return;
    const wrapper = wrapperRef.current;
    const cx = wrapper ? wrapper.clientWidth / 2 : fc.getWidth() / 2;
    const cy = wrapper ? wrapper.clientHeight / 2 : fc.getHeight() / 2;
    fc.zoomToPoint(new fabric.Point(cx, cy), zoom);
  }, [zoom]);

  // ── Load PDF ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!pdfUrl) return;
    annotationsRef.current = {};
    currentPageRef.current = 1;
    historyRef.current = [];
    historyPosRef.current = -1;
    onLoadingChange(true);
    pdfjsLib.getDocument(pdfUrl).promise
      .then((doc) => {
        pdfDocRef.current = doc;
        onPageCountChange(doc.numPages);
        return renderPage(1);
      })
      .catch((err) => { console.error('PDF load error:', err); onLoadingChange(false); });
  }, [pdfUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Page navigation ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!pdfDocRef.current || !fabricRef.current) return;
    if (currentPage === currentPageRef.current) return;
    saveCurrentPage();
    currentPageRef.current = currentPage;
    countRef.current = 1;
    historyRef.current = [];
    historyPosRef.current = -1;
    renderPage(currentPage);
  }, [currentPage, renderPage, saveCurrentPage]);

  // ── Expose handle ─────────────────────────────────────────────────────────────
  useImperativeHandle(ref, () => ({
    saveCurrentPage,

    undo: () => undoFnRef.current(),
    redo: () => redoFnRef.current(),

    getPageText: () => {
      const items = pdfTextItemsRef.current;
      if (!items.length) return '';
      // Sort top-to-bottom (y ascending in viewport space), then left-to-right
      const sorted = [...items].sort((a, b) => {
        if (Math.abs(a.y - b.y) > 4) return a.y - b.y;
        return a.x - b.x;
      });
      const lines: string[] = [];
      let lineStrs: string[] = [];
      let lastY: number | null = null;
      let lastFontSize = 12;
      for (const item of sorted) {
        const lineThreshold = lastFontSize * 0.55;
        if (lastY !== null && Math.abs(item.y - lastY) > lineThreshold) {
          if (lineStrs.length) lines.push(lineStrs.join(' ').trim());
          lineStrs = [];
        }
        lineStrs.push(item.str);
        lastY = item.y;
        lastFontSize = item.fontSize || 12;
      }
      if (lineStrs.length) lines.push(lineStrs.join(' ').trim());
      return lines.filter(Boolean).join('\n');
    },

    getAllPagesText: async () => {
      const doc = pdfDocRef.current;
      if (!doc) return '';
      const pageChunks: string[] = [];
      for (let p = 1; p <= doc.numPages; p++) {
        try {
          const page = await doc.getPage(p);
          const content = await page.getTextContent();
          type RawItem = { str: string; transform: number[]; width?: number };

          const items = (content.items as unknown[])
            .filter((it): it is RawItem =>
              typeof it === 'object' && it !== null && 'str' in it && 'transform' in it &&
              typeof (it as RawItem).str === 'string' && !!(it as RawItem).str.trim()
            )
            .map(it => ({
              ...it,
              // Font size ≈ magnitude of the x-scale component of the transform matrix
              fontSize: Math.max(6, Math.abs(it.transform[0]) || Math.abs(it.transform[3]) || 12),
            }));

          // Sort top-to-bottom (PDF y is bottom-up so larger y = higher on page)
          // then left-to-right within each line
          items.sort((a, b) => {
            const ay = a.transform[5], by = b.transform[5];
            const lineH = Math.max(a.fontSize, b.fontSize) * 0.5;
            if (Math.abs(ay - by) > lineH) return by - ay;
            return a.transform[4] - b.transform[4];
          });

          const lines: string[] = [];
          let lineItems: typeof items = [];
          let lastY: number | null = null;
          let lastFontSize = 12;

          for (const item of items) {
            const y = item.transform[5];
            // Use the taller font's half-height as the same-line tolerance
            const threshold = Math.max(lastFontSize, item.fontSize) * 0.55;
            if (lastY !== null && Math.abs(y - lastY) > threshold) {
              if (lineItems.length) lines.push(lineItems.map(i => i.str).join(' ').trim());
              lineItems = [];
            }
            lineItems.push(item);
            lastY = y;
            lastFontSize = item.fontSize;
          }
          if (lineItems.length) lines.push(lineItems.map(i => i.str).join(' ').trim());

          const pageText = lines.filter(Boolean).join('\n');
          if (pageText) pageChunks.push(`-- Page ${p} --\n${pageText}`);
        } catch {
          // Skip pages that fail (e.g. image-only pages)
        }
      }
      return pageChunks.join('\n\n');
    },

    fitToPage: () => {
      const fc = fabricRef.current;
      const dims = pageDimsRef.current;
      const wrapper = wrapperRef.current;
      if (!fc || !dims || !wrapper) return;
      const z = Math.max(0.05, Math.min(
        (wrapper.clientWidth - 32) / dims.w,
        (wrapper.clientHeight - 32) / dims.h
      ));
      const ox = (wrapper.clientWidth - dims.w * z) / 2;
      const oy = Math.max(16, (wrapper.clientHeight - dims.h * z) / 2);
      fc.setViewportTransform([z, 0, 0, z, ox, oy]);
      onZoomChange(z);
    },

    startCalibration: (cb: (px: number) => void) => {
      isCalibrating.current = true;
      calibCbRef.current = cb;
      calibPtsRef.current = [];
    },

    insertSignature: (dataUrl: string) => {
      const fc = fabricRef.current;
      if (!fc) return;
      fabric.Image.fromURL(dataUrl, (img) => {
        const vpt = fc.viewportTransform!;
        const z = fc.getZoom();
        img.set({
          left: (fc.getWidth() / 2 - vpt[4]) / z,
          top: (fc.getHeight() / 2 - vpt[5]) / z,
          originX: 'center', originY: 'center',
          scaleX: 0.45, scaleY: 0.45,
        });
        fc.add(img);
        fc.setActiveObject(img);
        fc.renderAll();
        snapshot();
      });
    },

    buildExportPDF: async () => {
      if (!pdfDocRef.current) return { pages: [], bytes: new Uint8Array() };
      saveCurrentPage();
      onLoadingChange(true);
      try {
        const numPages = pdfDocRef.current.numPages;
        const pdfOut = await PDFDocument.create();
        const pages: string[] = [];

        for (let p = 1; p <= numPages; p++) {
          const pngUrl = await renderPageForExport(p);
          pages.push(pngUrl);
          const b64 = pngUrl.split(',')[1];
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const pngImg = await pdfOut.embedPng(new Uint8Array(bytes));
          const pg = pdfOut.addPage([pngImg.width, pngImg.height]);
          pg.drawImage(pngImg, { x: 0, y: 0, width: pngImg.width, height: pngImg.height });
        }

        const out = await pdfOut.save();
        return { pages, bytes: out };
      } finally {
        onLoadingChange(false);
      }
    },
  }));

  // ── Export helper: render one page to PNG ─────────────────────────────────────
  const renderPageForExport = async (pageNum: number): Promise<string> => {
    const doc = pdfDocRef.current!;
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale: SCALE });

    const canvasA = document.createElement('canvas');
    canvasA.width = viewport.width;
    canvasA.height = viewport.height;
    await page.render({ canvasContext: canvasA.getContext('2d')!, viewport }).promise;

    const saved = annotationsRef.current[pageNum] ?? [];
    if (saved.length === 0) return canvasA.toDataURL('image/png');

    const tempEl = document.createElement('canvas');
    tempEl.width = viewport.width;
    tempEl.height = viewport.height;
    const tempFc = new fabric.Canvas(tempEl, {
      width: viewport.width, height: viewport.height, enableRetinaScaling: false,
    });
    (tempFc as unknown as Record<string, unknown>).backgroundColor = '';

    await new Promise<void>((resolve) => {
      fabric.util.enlivenObjects(
        saved,
        (objs: fabric.Object[]) => {
          objs.forEach((o) => tempFc.add(o));
          tempFc.renderAll();
          resolve();
        },
        'fabric'
      );
    });

    const annotUrl = tempFc.toDataURL({ format: 'png', multiplier: 1 });
    tempFc.dispose();

    const annotImg = await loadImage(annotUrl);
    canvasA.getContext('2d')!.drawImage(annotImg, 0, 0);
    return canvasA.toDataURL('image/png');
  };

  return (
    <div ref={wrapperRef} className="w-full h-full overflow-hidden relative" onContextMenu={handleContextMenu}>
      <canvas ref={canvasElRef} style={{ display: 'block' }} />

      {contextMenu && (
        <div
          className="absolute z-30 bg-gray-800 border border-gray-700 rounded-xl shadow-2xl py-1 overflow-hidden"
          style={{ left: contextMenu.x, top: contextMenu.y, minWidth: 176 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <CtxItem label="Copy"      shortcut="Ctrl+C" disabled={!contextMenu.hasSelection}  onClick={() => { copyFnRef.current();   setContextMenu(null); }} />
          <CtxItem label="Cut"       shortcut="Ctrl+X" disabled={!contextMenu.hasSelection}  onClick={() => { cutFnRef.current();    setContextMenu(null); }} />
          <CtxItem label="Paste"     shortcut="Ctrl+V" disabled={!contextMenu.hasClipboard}  onClick={() => { pasteFnRef.current();  setContextMenu(null); }} />
          <CtxItem label="Duplicate" shortcut="Ctrl+D" disabled={!contextMenu.hasSelection}  onClick={() => { dupFnRef.current();    setContextMenu(null); }} />
          <div className="h-px bg-gray-700 my-1 mx-2" />
          <CtxItem label="Delete"    shortcut="Del"    disabled={!contextMenu.hasSelection}  onClick={() => { deleteFnRef.current(); setContextMenu(null); }} danger />
        </div>
      )}
    </div>
  );
});

PDFCanvas.displayName = 'PDFCanvas';
export default PDFCanvas;

export function downloadBytes(bytes: Uint8Array, filename: string) {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.src = src;
  });
}
