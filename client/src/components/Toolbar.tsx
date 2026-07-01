import React from 'react';
import {
  MousePointer2, Hand, Minus, ArrowRight, Square, Circle,
  Type, Ruler, Hash, Stamp, PenLine, Eraser,
  TextCursor, ArrowLeftRight, Layers, SlidersHorizontal,
} from 'lucide-react';
import { Tool, StampConfig, LineStyle } from '../types';

export const STAMPS: StampConfig[] = [
  { label: 'APPROVED',   textColor: '#16a34a', bgColor: 'rgba(22,163,74,0.08)',   borderColor: '#16a34a' },
  { label: 'FOR REVIEW', textColor: '#2563eb', bgColor: 'rgba(37,99,235,0.08)',   borderColor: '#2563eb' },
  { label: 'CHECKED',    textColor: '#7c3aed', bgColor: 'rgba(124,58,237,0.08)',  borderColor: '#7c3aed' },
  { label: 'DRAFT',      textColor: '#d97706', bgColor: 'rgba(217,119,6,0.08)',   borderColor: '#d97706' },
  { label: 'AS BUILT',   textColor: '#0f766e', bgColor: 'rgba(15,118,110,0.08)', borderColor: '#0f766e' },
  { label: 'REJECTED',   textColor: '#dc2626', bgColor: 'rgba(220,38,38,0.08)',   borderColor: '#dc2626' },
];

const PALETTE = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6',
  '#8b5cf6', '#ec4899', '#14b8a6', '#000000', '#6b7280',
];

const WIDTHS = [1, 2, 4, 8];

const LINE_STYLES: { value: LineStyle; label: string; dash: string }[] = [
  { value: 'solid',  label: 'Solid',  dash: 'none' },
  { value: 'dashed', label: 'Dashed', dash: '8 5'  },
  { value: 'dotted', label: 'Dotted', dash: '2 5'  },
];

// ── Atoms ─────────────────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[9px] font-bold tracking-[0.12em] text-gray-500 uppercase px-1 pt-3 pb-1 first:pt-0">
      {children}
    </p>
  );
}

function ToolBtn({
  title, label, shortcut, active, onClick, children,
}: {
  title: string;
  label: string;
  shortcut?: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      title={`${title}${shortcut ? ` — ${shortcut}` : ''}`}
      onClick={onClick}
      className={`
        flex items-center gap-2 w-full px-2 py-[7px] rounded-lg text-left transition-all duration-100
        ${active
          ? 'bg-blue-600 text-white shadow-sm'
          : 'text-gray-400 hover:bg-gray-700 hover:text-gray-100'
        }
      `}
    >
      <span className="shrink-0 w-4 flex items-center justify-center">{children}</span>
      <span className="flex-1 text-[11px] font-medium leading-none">{label}</span>
      {shortcut && (
        <span className={`text-[9px] font-mono shrink-0 ${active ? 'text-blue-200' : 'text-gray-600'}`}>
          {shortcut}
        </span>
      )}
    </button>
  );
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface Props {
  tool: Tool;
  color: string;
  strokeWidth: number;
  fillShapes: boolean;
  lineStyle: LineStyle;
  opacity: number;
  selectedStamp: StampConfig | null;
  onToolChange: (t: Tool) => void;
  onColorChange: (c: string) => void;
  onStrokeWidthChange: (w: number) => void;
  onFillToggle: () => void;
  onLineStyleChange: (s: LineStyle) => void;
  onOpacityChange: (v: number) => void;
  onStampSelect: (s: StampConfig) => void;
  onSignatureClick: () => void;
  onCalibrateClick: () => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function Toolbar({
  tool, color, strokeWidth, fillShapes, lineStyle, opacity,
  selectedStamp, onToolChange, onColorChange, onStrokeWidthChange,
  onFillToggle, onLineStyleChange, onOpacityChange,
  onStampSelect, onSignatureClick, onCalibrateClick,
}: Props) {
  const opacityPct = Math.round(opacity * 100);

  return (
    <aside className="flex flex-col w-44 bg-gray-900 border-r border-gray-800 py-2 px-2 shrink-0 overflow-y-auto gap-0">

      {/* ── Navigate ── */}
      <SectionLabel>Navigate</SectionLabel>
      <ToolBtn title="Select and move objects" label="Select" shortcut="V" active={tool === 'select'} onClick={() => onToolChange('select')}>
        <MousePointer2 size={14} />
      </ToolBtn>
      <ToolBtn title="Pan / scroll the canvas" label="Pan" shortcut="Space" active={tool === 'pan'} onClick={() => onToolChange('pan')}>
        <Hand size={14} />
      </ToolBtn>

      {/* ── Draw ── */}
      <SectionLabel>Draw</SectionLabel>
      <ToolBtn title="Draw a straight line" label="Line" shortcut="L" active={tool === 'line'} onClick={() => onToolChange('line')}>
        <Minus size={14} />
      </ToolBtn>
      <ToolBtn title="Draw an arrow" label="Arrow" shortcut="A" active={tool === 'arrow'} onClick={() => onToolChange('arrow')}>
        <ArrowRight size={14} />
      </ToolBtn>
      <ToolBtn title="Draw a rectangle" label="Rectangle" shortcut="R" active={tool === 'rect'} onClick={() => onToolChange('rect')}>
        <Square size={14} />
      </ToolBtn>
      <ToolBtn title="Draw an ellipse" label="Ellipse" shortcut="E" active={tool === 'circle'} onClick={() => onToolChange('circle')}>
        <Circle size={14} />
      </ToolBtn>
      <ToolBtn title="Color-code an area — drag to draw, adjust opacity below" label="Overlay" shortcut="O" active={tool === 'overlay'} onClick={() => onToolChange('overlay')}>
        <Layers size={14} />
      </ToolBtn>

      {/* ── Annotate ── */}
      <SectionLabel>Annotate</SectionLabel>
      <ToolBtn title="Place a text box" label="Text" shortcut="T" active={tool === 'text'} onClick={() => onToolChange('text')}>
        <Type size={14} />
      </ToolBtn>
      <ToolBtn title="Click on PDF text to edit it in place" label="Edit PDF text" shortcut="X" active={tool === 'edittext'} onClick={() => onToolChange('edittext')}>
        <TextCursor size={14} />
      </ToolBtn>

      {/* Stamp with fly-out */}
      <div className="relative">
        <ToolBtn title="Place an approval stamp" label="Stamp" active={tool === 'stamp'} onClick={() => onToolChange(tool === 'stamp' ? 'select' : 'stamp')}>
          <Stamp size={14} />
        </ToolBtn>
        {tool === 'stamp' && (
          <div className="absolute left-full ml-2 top-0 bg-gray-800 border border-gray-700 rounded-xl p-2 shadow-2xl z-20 min-w-max space-y-1">
            <p className="text-[9px] uppercase tracking-widest text-gray-500 font-bold px-1 pb-1">Choose stamp</p>
            {STAMPS.map((s) => (
              <button
                key={s.label}
                onClick={() => onStampSelect(s)}
                className={`w-full text-left px-3 py-1.5 rounded-lg text-[11px] font-bold tracking-wide border transition-all ${
                  selectedStamp?.label === s.label ? 'ring-2 ring-white/30' : ''
                }`}
                style={{ color: s.textColor, borderColor: s.borderColor, backgroundColor: s.bgColor }}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <ToolBtn title="Insert a handwritten signature" label="Signature" active={tool === 'signature'} onClick={onSignatureClick}>
        <PenLine size={14} />
      </ToolBtn>

      {/* ── Measure ── */}
      <SectionLabel>Measure</SectionLabel>
      <ToolBtn title="Click two points to measure distance" label="Measure" shortcut="M" active={tool === 'measure'} onClick={() => onToolChange('measure')}>
        <Ruler size={14} />
      </ToolBtn>
      <ToolBtn title="Drag to place a dimension annotation — double-click label to edit" label="Dimension" active={tool === 'dimension'} onClick={() => onToolChange('dimension')}>
        <ArrowLeftRight size={14} />
      </ToolBtn>
      <ToolBtn title="Place numbered count markers" label="Count" shortcut="N" active={tool === 'count'} onClick={() => onToolChange('count')}>
        <Hash size={14} />
      </ToolBtn>
      <button
        onClick={onCalibrateClick}
        className="flex items-center justify-center gap-1.5 w-full mt-0.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-teal-300 text-[10px] font-medium transition-all"
        title="Set a real-world measurement scale"
      >
        <SlidersHorizontal size={11} />
        Set Scale
      </button>

      {/* ── Edit ── */}
      <SectionLabel>Edit</SectionLabel>
      <ToolBtn title="Click an object to remove it" label="Eraser" active={tool === 'eraser'} onClick={() => onToolChange('eraser')}>
        <Eraser size={14} />
      </ToolBtn>
      <button
        onClick={onFillToggle}
        title={fillShapes ? 'Shapes are filled — click for outline only' : 'Shapes are outline — click to fill'}
        className={`flex items-center gap-2 w-full px-2 py-[7px] rounded-lg text-left transition-all text-[11px] font-medium ${
          fillShapes
            ? 'bg-gray-700 text-gray-200'
            : 'text-gray-400 hover:bg-gray-700 hover:text-gray-100'
        }`}
      >
        <span className="w-4 flex items-center justify-center text-base leading-none">
          {fillShapes ? '■' : '□'}
        </span>
        <span>{fillShapes ? 'Filled' : 'Outline'}</span>
      </button>

      {/* ── Line style ── */}
      <SectionLabel>Line style</SectionLabel>
      <div className="flex gap-1 mb-1">
        {LINE_STYLES.map((s) => (
          <button
            key={s.value}
            title={s.label}
            onClick={() => onLineStyleChange(s.value)}
            className={`flex-1 flex items-center justify-center h-8 rounded-lg transition-all ${
              lineStyle === s.value ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-white'
            }`}
          >
            <svg width="22" height="8" viewBox="0 0 22 8">
              <line x1="1" y1="4" x2="21" y2="4" stroke="currentColor" strokeWidth="1.8"
                strokeDasharray={s.dash === 'none' ? undefined : s.dash} strokeLinecap="round" />
            </svg>
          </button>
        ))}
      </div>

      {/* ── Stroke width ── */}
      <SectionLabel>Stroke width</SectionLabel>
      <div className="flex gap-1 mb-1">
        {WIDTHS.map((w) => (
          <button
            key={w}
            title={`${w}px`}
            onClick={() => onStrokeWidthChange(w)}
            className={`flex-1 flex items-center justify-center h-8 rounded-lg transition-all ${
              strokeWidth === w ? 'bg-blue-600' : 'bg-gray-800 hover:bg-gray-700'
            }`}
          >
            <div
              className="rounded-full bg-current"
              style={{ width: Math.min(w * 3 + 2, 18), height: Math.max(w, 1.5) }}
            />
          </button>
        ))}
      </div>

      {/* ── Color ── */}
      <SectionLabel>Color</SectionLabel>
      <div className="grid grid-cols-5 gap-1 mb-1">
        {PALETTE.map((c) => (
          <button
            key={c}
            title={c}
            onClick={() => onColorChange(c)}
            style={{ background: c }}
            className={`
              w-full aspect-square rounded-md transition-all
              ${color === c
                ? 'ring-2 ring-white ring-offset-1 ring-offset-gray-900 scale-110 shadow-lg'
                : 'ring-1 ring-gray-700 hover:scale-105 hover:ring-gray-500'
              }
            `}
          />
        ))}
        {/* Custom colour picker */}
        <label
          title="Custom color"
          className="w-full aspect-square rounded-md cursor-pointer ring-1 ring-gray-700 hover:ring-gray-500 overflow-hidden transition-all"
          style={{ background: 'conic-gradient(red,yellow,lime,aqua,blue,magenta,red)' }}
        >
          <input
            type="color"
            value={color}
            onChange={(e) => onColorChange(e.target.value)}
            className="opacity-0 w-0 h-0"
          />
        </label>
      </div>

      {/* ── Overlay opacity ── */}
      <SectionLabel>Overlay opacity</SectionLabel>
      <div className="space-y-1.5 mb-2">
        <div className="flex items-center gap-2 px-0.5">
          <input
            type="range"
            min={10}
            max={95}
            step={5}
            value={opacityPct}
            onChange={(e) => onOpacityChange(Number(e.target.value) / 100)}
            className="flex-1 h-1 accent-blue-500 cursor-pointer"
          />
          <span className="text-[11px] text-gray-300 w-8 text-right tabular-nums font-medium">{opacityPct}%</span>
        </div>
        <div className="flex gap-1">
          {[25, 50, 75].map((p) => (
            <button
              key={p}
              onClick={() => onOpacityChange(p / 100)}
              className={`flex-1 text-[10px] py-1 rounded-lg font-medium transition-all ${
                opacityPct === p
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-white'
              }`}
            >
              {p}%
            </button>
          ))}
        </div>
      </div>

    </aside>
  );
}
