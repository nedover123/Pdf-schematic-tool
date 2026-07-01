
import React from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize2, RotateCcw } from 'lucide-react';

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0];

interface Props {
  currentPage: number;
  totalPages: number;
  zoom: number;
  onPageChange: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onFitToPage: () => void;
  onResetZoom: () => void;
}

export default function PageControls({
  currentPage,
  totalPages,
  zoom,
  onPageChange,
  onZoomChange,
  onFitToPage,
  onResetZoom,
}: Props) {
  const canPrev = currentPage > 1;
  const canNext = currentPage < totalPages;

  const stepZoomIn = () => {
    const next = ZOOM_STEPS.find((z) => z > zoom + 0.001) ?? zoom;
    onZoomChange(next);
  };

  const stepZoomOut = () => {
    const prev = [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001) ?? zoom;
    onZoomChange(prev);
  };

  return (
    <footer className="flex items-center justify-between px-4 py-2 bg-gray-900 border-t border-gray-800 shrink-0">
      {/* Page navigation */}
      <div className="flex items-center gap-1">
        <button
          onClick={() => canPrev && onPageChange(currentPage - 1)}
          disabled={!canPrev}
          title="Previous page"
          className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronLeft size={16} />
        </button>

        <div className="flex items-center gap-1.5 text-xs text-gray-400 px-1">
          <span>Page</span>
          <input
            type="number"
            min={1}
            max={totalPages}
            value={currentPage}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v) && v >= 1 && v <= totalPages) onPageChange(v);
            }}
            className="w-10 text-center bg-gray-800 border border-gray-700 rounded-lg px-1 py-0.5 text-white text-xs focus:outline-none focus:border-blue-500"
          />
          <span className="text-gray-600">of {totalPages}</span>
        </div>

        <button
          onClick={() => canNext && onPageChange(currentPage + 1)}
          disabled={!canNext}
          title="Next page"
          className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronRight size={16} />
        </button>
      </div>

      {/* Zoom controls */}
      <div className="flex items-center gap-0.5">
        <button
          onClick={onFitToPage}
          title="Fit page to window"
          className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white transition-colors"
        >
          <Maximize2 size={15} />
        </button>
        <button
          onClick={onResetZoom}
          title="Reset zoom to 100%"
          className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white transition-colors"
        >
          <RotateCcw size={14} />
        </button>

        <div className="w-px h-4 bg-gray-700 mx-1" />

        <button
          onClick={stepZoomOut}
          disabled={zoom <= ZOOM_STEPS[0]}
          title="Zoom out"
          className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ZoomOut size={16} />
        </button>

        <span className="text-xs text-gray-300 w-12 text-center tabular-nums font-medium">
          {Math.round(zoom * 100)}%
        </span>

        <button
          onClick={stepZoomIn}
          disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
          title="Zoom in"
          className="p-1.5 rounded-lg hover:bg-gray-700 text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ZoomIn size={16} />
        </button>
      </div>
    </footer>
  );
}
