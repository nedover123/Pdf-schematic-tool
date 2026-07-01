import React, { useState } from 'react';
import { X, Download, ZoomIn, ZoomOut, FileText } from 'lucide-react';

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0];
const BASE_PAGE_WIDTH = 700; // px at 100% zoom

interface Props {
  isOpen: boolean;
  pages: string[];
  filename: string;
  onClose: () => void;
  onDownload: () => void;
}

export default function ExportPreviewModal({ isOpen, pages, filename, onClose, onDownload }: Props) {
  const [zoom, setZoom] = useState(1.0);

  if (!isOpen) return null;

  const stepZoomIn = () => setZoom((z) => ZOOM_STEPS.find((s) => s > z + 0.001) ?? z);
  const stepZoomOut = () => setZoom((z) => [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001) ?? z);
  const displayName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-800 rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText size={18} className="text-blue-400 shrink-0" />
            <h2 className="text-base font-semibold text-white shrink-0">Preview Export</h2>
            <span className="text-gray-500 text-sm truncate">{displayName}</span>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white shrink-0">
            <X size={20} />
          </button>
        </div>

        {/* Zoom controls */}
        <div
          className="flex items-center justify-center gap-1 px-5 py-2 border-b border-gray-700 shrink-0"
          style={{ backgroundColor: '#1a2032' }}
        >
          <button
            onClick={stepZoomOut}
            disabled={zoom <= ZOOM_STEPS[0]}
            title="Zoom out"
            className="p-1.5 rounded hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-gray-300"
          >
            <ZoomOut size={16} />
          </button>
          <span className="text-sm text-gray-300 w-14 text-center tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={stepZoomIn}
            disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            title="Zoom in"
            className="p-1.5 rounded hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-gray-300"
          >
            <ZoomIn size={16} />
          </button>
        </div>

        {/* Pages */}
        <div className="flex-1 overflow-auto bg-gray-900 p-6 flex flex-col items-center gap-6">
          {pages.map((src, i) => (
            <div key={i} className="flex flex-col items-center gap-1.5">
              <img
                src={src}
                alt={`Page ${i + 1}`}
                style={{ width: `${BASE_PAGE_WIDTH * zoom}px` }}
                className="shadow-lg bg-white"
              />
              <span className="text-xs text-gray-500">
                Page {i + 1} of {pages.length}
              </span>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-gray-700 shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onDownload}
            className="flex items-center gap-2 px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 rounded-lg font-medium transition-colors"
          >
            <Download size={15} />
            Download PDF
          </button>
        </div>
      </div>
    </div>
  );
}
