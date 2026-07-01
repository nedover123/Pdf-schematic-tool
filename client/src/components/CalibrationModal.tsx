import React, { useState } from 'react';
import { X, Crosshair, Ruler } from 'lucide-react';
import { Calibration, MeasureUnit } from '../types';
import { UNIT_OPTIONS } from '../utils/measurement';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  current: Calibration | null;
  onCalibrate: (cal: Calibration) => void;
  onStartPicking: (callback: (pixels: number) => void) => void;
}

type Step = 'intro' | 'picking' | 'entry';

export default function CalibrationModal({
  isOpen,
  onClose,
  current,
  onCalibrate,
  onStartPicking,
}: Props) {
  const [step, setStep] = useState<Step>('intro');
  const [pixelDist, setPixelDist] = useState<number | null>(null);
  const [realDist, setRealDist] = useState('');
  const [unit, setUnit] = useState<MeasureUnit>('m');

  if (!isOpen) return null;

  const handleStartPicking = () => {
    setStep('picking');
    onStartPicking((px) => {
      setPixelDist(px);
      setStep('entry');
    });
  };

  const handleSet = () => {
    const d = parseFloat(realDist);
    if (!d || !pixelDist || isNaN(d) || d <= 0) return;
    onCalibrate({ pixelsPerUnit: pixelDist / d, unit });
    handleClose();
  };

  const handleClose = () => {
    setStep('intro');
    setPixelDist(null);
    setRealDist('');
    onClose();
  };

  // During picking, show a floating banner instead of full modal
  if (step === 'picking') {
    return (
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
        <div className="flex items-center gap-4 bg-blue-900 border border-blue-600 text-white px-6 py-3 rounded-xl shadow-2xl text-sm">
          <Crosshair size={18} className="text-blue-300 shrink-0" />
          <span>Click two points on a known dimension (e.g. a scale bar)</span>
          <button
            onClick={() => { setStep('intro'); onClose(); }}
            className="ml-2 text-blue-300 hover:text-white transition-colors font-medium"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-800 rounded-xl shadow-2xl w-full max-w-md">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700">
          <div className="flex items-center gap-2">
            <Ruler size={18} className="text-blue-400" />
            <h2 className="text-base font-semibold text-white">Set Measurement Scale</h2>
          </div>
          <button onClick={handleClose} className="text-gray-400 hover:text-white">
            <X size={20} />
          </button>
        </div>

        <div className="p-5">
          {step === 'intro' && (
            <>
              <p className="text-gray-300 text-sm mb-2">
                Calibrate the scale so measurements show real-world distances.
              </p>
              <p className="text-gray-400 text-sm mb-4">
                You'll click two points on a known reference (scale bar, dimension line, etc.)
                and enter the real distance between them.
              </p>
              {current && (
                <div className="bg-gray-700/60 rounded-lg px-4 py-2 mb-4 text-xs text-gray-300">
                  Current scale: <span className="text-white font-medium">
                    {current.pixelsPerUnit.toFixed(2)} px / {current.unit}
                  </span>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  onClick={handleClose}
                  className="px-4 py-2 text-sm bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleStartPicking}
                  className="flex items-center gap-2 px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 rounded-lg font-medium transition-colors"
                >
                  <Crosshair size={15} />
                  Pick Two Points
                </button>
              </div>
            </>
          )}

          {step === 'entry' && pixelDist !== null && (
            <>
              <p className="text-gray-400 text-sm mb-1">
                Measured pixel distance: <span className="text-white">{pixelDist.toFixed(1)} px</span>
              </p>
              <p className="text-gray-300 text-sm mb-4">
                Enter the real-world distance this represents:
              </p>

              <div className="flex gap-2 mb-5">
                <input
                  type="number"
                  min="0.0001"
                  step="any"
                  value={realDist}
                  onChange={(e) => setRealDist(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSet()}
                  placeholder="e.g. 10"
                  autoFocus
                  className="flex-1 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white text-sm focus:outline-none focus:border-blue-500"
                />
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as MeasureUnit)}
                  className="px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white text-sm focus:outline-none focus:border-blue-500"
                >
                  {UNIT_OPTIONS.filter((o) => o.value !== 'px').map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-between">
                <button
                  onClick={handleStartPicking}
                  className="text-sm text-gray-400 hover:text-white transition-colors"
                >
                  Re-pick points
                </button>
                <div className="flex gap-2">
                  <button
                    onClick={handleClose}
                    className="px-4 py-2 text-sm bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSet}
                    disabled={!realDist || parseFloat(realDist) <= 0}
                    className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 rounded-lg font-medium transition-colors disabled:opacity-40"
                  >
                    Set Scale
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
