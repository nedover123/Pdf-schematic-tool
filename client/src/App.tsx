import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  Upload, Download, FileText, Loader2,
  Undo2, Redo2, Ruler, ClipboardCopy, X,
} from 'lucide-react';
import axios from 'axios';
import Toolbar from './components/Toolbar';
import PDFCanvas, { PDFCanvasHandle, downloadBytes } from './components/PDFCanvas';
import PageControls from './components/PageControls';
import SignaturePad from './components/SignaturePad';
import CalibrationModal from './components/CalibrationModal';
import ExportPreviewModal from './components/ExportPreviewModal';
import { Tool, UploadedFile, Calibration, StampConfig, LineStyle } from './types';

// ── Header divider ─────────────────────────────────────────────────────────────
function Divider() {
  return <div className="w-px h-5 bg-gray-700 mx-1 shrink-0" />;
}

// ── Icon button ────────────────────────────────────────────────────────────────
function IconBtn({
  onClick, title, disabled = false, children,
}: {
  onClick: () => void; title: string; disabled?: boolean; children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      disabled={disabled}
      className="p-2 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-gray-100 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

export default function App() {
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [color, setColor] = useState('#ef4444');
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [fillShapes, setFillShapes] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [zoom, setZoom] = useState(1.0);
  const [isLoading, setIsLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [exportName, setExportName] = useState('annotated-schematic');

  const [overlayOpacity, setOverlayOpacity] = useState(0.4);
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [selectedStamp, setSelectedStamp] = useState<StampConfig | null>(null);
  const [showSignaturePad, setShowSignaturePad] = useState(false);
  const [showCalibration, setShowCalibration] = useState(false);
  const [lineStyle, setLineStyle] = useState<LineStyle>('solid');
  const [fontSize, setFontSize] = useState(14);
  const [fontFamily, setFontFamily] = useState('Arial');
  const [extractedText, setExtractedText] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [previewPages, setPreviewPages] = useState<string[] | null>(null);
  const [previewBytes, setPreviewBytes] = useState<Uint8Array | null>(null);

  const canvasRef = useRef<PDFCanvasHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const extractTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (extractedText !== null) {
      setTimeout(() => {
        extractTextareaRef.current?.focus();
        extractTextareaRef.current?.select();
      }, 50);
    }
  }, [extractedText !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Upload ───────────────────────────────────────────────────────────────
  const handleUpload = useCallback(async (file: File) => {
    if (!file || file.type !== 'application/pdf') {
      alert('Please select a valid PDF file.');
      return;
    }
    setIsLoading(true);
    try {
      const form = new FormData();
      form.append('pdf', file);
      const { data } = await axios.post<UploadedFile>('/api/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setUploadedFile(data);
      setCurrentPage(1);
      setTotalPages(0);
      setZoom(1.0);
      setCalibration(null);
      setExportName(file.name.replace(/\.pdf$/i, '-annotated'));
    } catch {
      alert('Upload failed — is the server running on port 3001?');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) handleUpload(f);
    e.target.value = '';
  };

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleUpload(f);
  }, [handleUpload]);

  // ─── Export ───────────────────────────────────────────────────────────────
  const handleExport = useCallback(async () => {
    if (!canvasRef.current || !uploadedFile) return;
    const { pages, bytes } = await canvasRef.current.buildExportPDF();
    setPreviewPages(pages);
    setPreviewBytes(bytes);
  }, [uploadedFile]);

  const handleClosePreview = useCallback(() => {
    setPreviewPages(null);
    setPreviewBytes(null);
  }, []);

  const handleDownloadExport = useCallback(() => {
    if (!previewBytes) return;
    downloadBytes(previewBytes, exportName.endsWith('.pdf') ? exportName : `${exportName}.pdf`);
    setPreviewPages(null);
    setPreviewBytes(null);
  }, [previewBytes, exportName]);

  // ─── Extract text ─────────────────────────────────────────────────────────
  const handleExtractText = useCallback(async () => {
    if (!canvasRef.current) return;
    setExtracting(true);
    try {
      const text = await canvasRef.current.getAllPagesText();
      setExtractedText(text);
    } finally {
      setExtracting(false);
    }
  }, []);

  // ─── Keyboard shortcuts ───────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const toolMap: Record<string, Tool> = {
        v: 'select', ' ': 'pan', l: 'line', a: 'arrow',
        r: 'rect', e: 'circle', t: 'text',
        m: 'measure', n: 'count', x: 'edittext',
        o: 'overlay',
      };
      const mapped = toolMap[e.key.toLowerCase()];
      if (mapped && !e.ctrlKey && !e.metaKey) setTool(mapped);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ─── Misc handlers ────────────────────────────────────────────────────────
  const handleStampSelect = useCallback((s: StampConfig) => { setSelectedStamp(s); }, []);
  const handleSignatureInsert = useCallback((dataUrl: string) => {
    canvasRef.current?.insertSignature(dataUrl);
    setShowSignaturePad(false);
    setTool('select');
  }, []);
  const handleSignatureClick = useCallback(() => { setShowSignaturePad(true); }, []);
  const handleStartPicking = useCallback((cb: (pixels: number) => void) => {
    canvasRef.current?.startCalibration(cb);
  }, []);
  const handleFitToPage = useCallback(() => { canvasRef.current?.fitToPage(); }, []);
  const handleResetZoom = useCallback(() => { setZoom(1.0); }, []);

  const pdfUrl = uploadedFile?.url ?? null;

  return (
    <div className="flex flex-col h-screen bg-gray-950 text-gray-100 select-none">

      {/* ── Top bar ──────────────────────────────────────────────────────────── */}
      <header className="flex items-center gap-1 px-3 py-2 bg-gray-900 border-b border-gray-800 shrink-0">

        {/* Brand */}
        <div className="flex items-center gap-2 px-1 mr-2 shrink-0">
          <FileText size={18} className="text-blue-400" />
          <span className="font-semibold text-white text-sm tracking-tight">Schematic Editor</span>
        </div>

        <Divider />

        {/* Open / Upload */}
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm font-medium text-gray-300 hover:bg-gray-700 hover:text-white transition-colors disabled:opacity-40"
        >
          <Upload size={14} />
          Open PDF
        </button>

        {/* Filename pill */}
        {uploadedFile && (
          <>
            <Divider />
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-gray-800 max-w-[220px]">
              <FileText size={13} className="text-gray-500 shrink-0" />
              <span className="text-xs text-gray-300 truncate" title={uploadedFile.filename}>
                {uploadedFile.filename}
              </span>
            </div>
          </>
        )}

        <div className="flex-1" />

        {/* Undo / Redo */}
        {uploadedFile && (
          <>
            <div className="flex items-center gap-0.5">
              <IconBtn onClick={() => canvasRef.current?.undo()} title="Undo (Ctrl+Z)">
                <Undo2 size={16} />
              </IconBtn>
              <IconBtn onClick={() => canvasRef.current?.redo()} title="Redo (Ctrl+Y)">
                <Redo2 size={16} />
              </IconBtn>
            </div>
            <Divider />
          </>
        )}

        {/* Extract text */}
        {uploadedFile && (
          <>
            <IconBtn
              onClick={handleExtractText}
              disabled={extracting}
              title="Extract all text from the document"
            >
              {extracting
                ? <Loader2 size={16} className="animate-spin" />
                : <ClipboardCopy size={16} />
              }
            </IconBtn>
            <Divider />
          </>
        )}

        {/* Calibration pill */}
        {calibration && (
          <>
            <button
              onClick={() => setShowCalibration(true)}
              title="Change measurement scale"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-teal-300 bg-teal-950 border border-teal-800 hover:bg-teal-900 transition-colors shrink-0"
            >
              <Ruler size={12} />
              1 {calibration.unit} = {calibration.pixelsPerUnit.toFixed(1)} px
            </button>
            <Divider />
          </>
        )}

        {/* Export name + button */}
        {uploadedFile && (
          <div className="flex items-center gap-1 shrink-0">
            <input
              type="text"
              value={exportName}
              onChange={(e) => setExportName(e.target.value)}
              placeholder="filename"
              className="w-40 px-2 py-1.5 rounded-lg bg-gray-800 border border-gray-700 text-xs text-gray-200 placeholder-gray-600 focus:outline-none focus:border-blue-500"
            />
            <button
              onClick={handleExport}
              disabled={isLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 rounded-lg text-sm font-medium text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            >
              <Download size={14} />
              Export PDF
            </button>
          </div>
        )}

        {isLoading && <Loader2 size={16} className="animate-spin text-blue-400 shrink-0 ml-1" />}
        <input ref={fileInputRef} type="file" accept="application/pdf" className="hidden" onChange={onFileChange} />
      </header>

      {/* ── Text context bar ──────────────────────────────────────────────────── */}
      {tool === 'text' && (
        <div className="flex items-center gap-3 px-4 py-2 bg-gray-900 border-b border-gray-800 shrink-0">
          <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold shrink-0">Text</span>
          <div className="w-px h-4 bg-gray-700" />
          <select
            value={fontFamily}
            onChange={(e) => setFontFamily(e.target.value)}
            className="bg-gray-800 border border-gray-700 text-white text-xs rounded-lg px-2 py-1 focus:outline-none focus:border-blue-500"
          >
            <option value="Arial">Arial</option>
            <option value="Georgia">Georgia</option>
            <option value="Courier New">Courier New</option>
            <option value="Roboto">Roboto</option>
            <option value="Times New Roman">Times New Roman</option>
            <option value="Dancing Script">Dancing Script</option>
          </select>
          <div className="w-px h-4 bg-gray-700" />
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-gray-500">Size</span>
            <button
              onClick={() => setFontSize((s) => Math.max(8, s - 2))}
              className="w-6 h-6 flex items-center justify-center rounded-md bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm font-bold"
            >
              −
            </button>
            <input
              type="number"
              min={6}
              max={120}
              value={fontSize}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!isNaN(v) && v >= 6 && v <= 120) setFontSize(v);
              }}
              className="w-12 text-center bg-gray-800 border border-gray-700 rounded-lg px-1 py-0.5 text-white text-xs focus:outline-none focus:border-blue-500"
            />
            <button
              onClick={() => setFontSize((s) => Math.min(120, s + 2))}
              className="w-6 h-6 flex items-center justify-center rounded-md bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm font-bold"
            >
              +
            </button>
          </div>
        </div>
      )}

      {/* ── Main layout ───────────────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0">
        <Toolbar
          tool={tool}
          color={color}
          strokeWidth={strokeWidth}
          fillShapes={fillShapes}
          lineStyle={lineStyle}
          opacity={overlayOpacity}
          selectedStamp={selectedStamp}
          onToolChange={setTool}
          onColorChange={setColor}
          onStrokeWidthChange={setStrokeWidth}
          onFillToggle={() => setFillShapes((f) => !f)}
          onLineStyleChange={setLineStyle}
          onOpacityChange={setOverlayOpacity}
          onStampSelect={handleStampSelect}
          onSignatureClick={handleSignatureClick}
          onCalibrateClick={() => setShowCalibration(true)}
        />

        <main
          className={`flex-1 min-w-0 overflow-hidden bg-gray-800 tool-${tool}`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
        >
          {!uploadedFile ? (
            /* ── Empty / drop state ─────────────────────────────────────── */
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`
                flex flex-col items-center justify-center h-full gap-6 cursor-pointer
                transition-all duration-150 group
                ${isDragging
                  ? 'bg-blue-950/40'
                  : 'hover:bg-gray-700/20'
                }
              `}
            >
              <div className={`
                flex flex-col items-center gap-4 p-12 rounded-2xl border-2 border-dashed transition-all duration-150
                ${isDragging
                  ? 'border-blue-400 bg-blue-900/20 scale-[1.02]'
                  : 'border-gray-600 group-hover:border-gray-500'
                }
              `}>
                <div className={`
                  p-5 rounded-2xl transition-all duration-150
                  ${isDragging ? 'bg-blue-800/40' : 'bg-gray-700/60 group-hover:bg-gray-700'}
                `}>
                  {isDragging
                    ? <Upload size={40} className="text-blue-300" />
                    : <FileText size={40} className="text-gray-400 group-hover:text-gray-300 transition-colors" />
                  }
                </div>
                <div className="text-center space-y-1">
                  <p className="text-lg font-semibold text-gray-200">
                    {isDragging ? 'Drop to open' : 'Open a PDF'}
                  </p>
                  <p className="text-sm text-gray-500">
                    {isDragging
                      ? 'Release to load the document'
                      : 'Click here or drag a PDF file to get started'
                    }
                  </p>
                </div>
                {!isDragging && (
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[10px] px-2 py-0.5 rounded bg-gray-700 text-gray-500 font-mono">Schematics</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-gray-700 text-gray-500 font-mono">Blueprints</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-gray-700 text-gray-500 font-mono">Drawings</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <PDFCanvas
              ref={canvasRef}
              pdfUrl={pdfUrl}
              tool={tool}
              color={color}
              strokeWidth={strokeWidth}
              fillShapes={fillShapes}
              lineStyle={lineStyle}
              fontSize={fontSize}
              fontFamily={fontFamily}
              overlayOpacity={overlayOpacity}
              currentPage={currentPage}
              zoom={zoom}
              calibration={calibration}
              selectedStamp={selectedStamp}
              onPageCountChange={setTotalPages}
              onLoadingChange={setIsLoading}
              onZoomChange={setZoom}
              onTextSelected={(ff, fs) => { setFontFamily(ff); setFontSize(fs); }}
            />
          )}
        </main>
      </div>

      {/* ── Footer / page controls ────────────────────────────────────────────── */}
      {uploadedFile && totalPages > 0 && (
        <PageControls
          currentPage={currentPage}
          totalPages={totalPages}
          zoom={zoom}
          onPageChange={setCurrentPage}
          onZoomChange={setZoom}
          onFitToPage={handleFitToPage}
          onResetZoom={handleResetZoom}
        />
      )}

      {/* ── Modals ───────────────────────────────────────────────────────────── */}
      <SignaturePad
        isOpen={showSignaturePad}
        onClose={() => setShowSignaturePad(false)}
        onInsert={handleSignatureInsert}
      />

      <CalibrationModal
        isOpen={showCalibration}
        onClose={() => setShowCalibration(false)}
        current={calibration}
        onCalibrate={setCalibration}
        onStartPicking={handleStartPicking}
      />

      <ExportPreviewModal
        isOpen={previewPages !== null}
        pages={previewPages ?? []}
        filename={exportName}
        onClose={handleClosePreview}
        onDownload={handleDownloadExport}
      />

      {/* ── Extracted text modal ──────────────────────────────────────────────── */}
      {extractedText !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-6">
          <div className="bg-gray-800 border border-gray-700 rounded-2xl shadow-2xl flex flex-col w-full max-w-4xl" style={{ height: '85vh' }}>
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-700 shrink-0">
              <div className="flex items-center gap-3">
                <span className="font-semibold text-white text-sm">Extracted Text</span>
                {extractedText && (
                  <span className="text-[10px] text-gray-500 font-mono">
                    {extractedText.split('\n').length} lines · {extractedText.length} chars
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { extractTextareaRef.current?.focus(); extractTextareaRef.current?.select(); }}
                  className="px-2.5 py-1 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-medium transition-colors"
                >
                  Select all
                </button>
                <button
                  onClick={() => navigator.clipboard.writeText(extractedText ?? '')}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
                >
                  <ClipboardCopy size={12} /> Copy all
                </button>
                <button
                  onClick={() => setExtractedText(null)}
                  className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white transition-colors"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            {/* Body */}
            <textarea
              ref={extractTextareaRef}
              value={extractedText ?? ''}
              onChange={(e) => setExtractedText(e.target.value)}
              placeholder="(No text found on this document)"
              spellCheck={false}
              className="flex-1 min-h-0 bg-gray-900 text-gray-200 text-[13px] leading-relaxed font-mono p-5 resize-none focus:outline-none rounded-b-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
