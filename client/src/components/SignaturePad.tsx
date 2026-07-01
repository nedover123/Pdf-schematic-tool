import React, { useRef, useState, useEffect } from 'react';
import { X, Trash2, CheckCircle2 } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onInsert: (dataUrl: string) => void;
}

const FONTS = [
  { label: 'Handwriting', value: "'Dancing Script', cursive" },
  { label: 'Brush', value: "'Pacifico', cursive" },
  { label: 'Print', value: 'Arial, sans-serif' },
];

export default function SignaturePad({ isOpen, onClose, onInsert }: Props) {
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [typedName, setTypedName] = useState('');
  const [fontIdx, setFontIdx] = useState(0);
  const [color, setColor] = useState('#000000');
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const isPenDown = useRef(false);
  const lastPos = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (isOpen) clear();
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const getPos = (canvas: HTMLCanvasElement, e: React.PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    isPenDown.current = true;
    const canvas = drawCanvasRef.current!;
    canvas.setPointerCapture(e.pointerId);
    const pos = getPos(canvas, e);
    const ctx = canvas.getContext('2d')!;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    lastPos.current = pos;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isPenDown.current || !lastPos.current) return;
    const canvas = drawCanvasRef.current!;
    const pos = getPos(canvas, e);
    const ctx = canvas.getContext('2d')!;
    ctx.strokeStyle = color;
    ctx.lineWidth = e.pressure > 0 ? Math.max(1, e.pressure * 4) : 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    lastPos.current = pos;
  };

  const onPointerUp = () => {
    isPenDown.current = false;
    lastPos.current = null;
  };

  const clear = () => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height);
  };

  const buildSignatureUrl = (): string | null => {
    if (mode === 'draw') {
      const canvas = drawCanvasRef.current;
      if (!canvas) return null;
      // Check if anything was drawn
      const ctx = canvas.getContext('2d')!;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const hasContent = data.some((v, i) => i % 4 === 3 && v > 0);
      if (!hasContent) return null;
      return canvas.toDataURL('image/png');
    } else {
      if (!typedName.trim()) return null;
      const temp = document.createElement('canvas');
      temp.width = 440;
      temp.height = 130;
      const ctx = temp.getContext('2d')!;
      ctx.font = `60px ${FONTS[fontIdx].value}`;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(typedName, 220, 65);
      return temp.toDataURL('image/png');
    }
  };

  const handleInsert = () => {
    const url = buildSignatureUrl();
    if (!url) return;
    onInsert(url);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700">
          <h2 className="text-base font-semibold text-white">Add Signature</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-700">
          {(['draw', 'type'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                mode === m
                  ? 'text-blue-400 border-b-2 border-blue-400'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              {m === 'draw' ? 'Draw' : 'Type'}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4">
          {/* Color picker */}
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-400">Color:</span>
            {['#000000', '#1a1a8c', '#8b0000'].map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                className={`w-7 h-7 rounded-full border-2 ${color === c ? 'border-white' : 'border-transparent'}`}
                style={{ background: c }}
              />
            ))}
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-7 h-7 rounded cursor-pointer border border-gray-600"
              title="Custom color"
            />
          </div>

          {mode === 'draw' ? (
            <>
              <div
                className="relative rounded-lg overflow-hidden border-2 border-dashed border-gray-600"
                style={{ background: '#fff' }}
              >
                <canvas
                  ref={drawCanvasRef}
                  width={460}
                  height={160}
                  className="block w-full touch-none"
                  style={{ cursor: 'crosshair' }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerLeave={onPointerUp}
                />
                <span className="absolute top-2 left-3 text-gray-400 text-xs pointer-events-none select-none">
                  Draw your signature here
                </span>
              </div>
            </>
          ) : (
            <>
              <input
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="Type your name"
                className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white text-sm focus:outline-none focus:border-blue-500"
              />
              <div className="flex gap-2">
                {FONTS.map((f, i) => (
                  <button
                    key={f.label}
                    onClick={() => setFontIdx(i)}
                    className={`flex-1 py-2 text-xs rounded border transition-colors ${
                      fontIdx === i
                        ? 'border-blue-500 bg-blue-900/30 text-blue-300'
                        : 'border-gray-600 text-gray-400 hover:border-gray-400'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {/* Preview */}
              {typedName && (
                <div className="bg-white rounded-lg p-4 text-center" style={{ minHeight: 70 }}>
                  <span
                    style={{ fontFamily: FONTS[fontIdx].value, fontSize: 40, color, lineHeight: 1.2 }}
                  >
                    {typedName}
                  </span>
                </div>
              )}
            </>
          )}

          {/* Actions */}
          <div className="flex justify-between pt-1">
            <button
              onClick={clear}
              className="flex items-center gap-1.5 px-3 py-2 text-sm text-gray-400 hover:text-white transition-colors"
            >
              <Trash2 size={15} />
              Clear
            </button>
            <div className="flex gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg text-sm transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleInsert}
                className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-sm font-medium transition-colors"
              >
                <CheckCircle2 size={15} />
                Insert
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
