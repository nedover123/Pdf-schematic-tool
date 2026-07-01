import { MeasureUnit, Calibration } from '../types';

export const UNIT_OPTIONS: { value: MeasureUnit; label: string }[] = [
  { value: 'px', label: 'Pixels (uncalibrated)' },
  { value: 'mm', label: 'Millimeters (mm)' },
  { value: 'cm', label: 'Centimeters (cm)' },
  { value: 'm', label: 'Meters (m)' },
  { value: 'in', label: 'Inches (in)' },
  { value: 'ft', label: 'Feet (ft)' },
];

const UNIT_SYMBOL: Record<MeasureUnit, string> = {
  px: 'px', mm: 'mm', cm: 'cm', m: 'm', in: '"', ft: "'",
};

export function formatMeasurement(pixels: number, cal: Calibration | null): string {
  if (!cal || cal.unit === 'px') return `${Math.round(pixels)} px`;
  const value = pixels / cal.pixelsPerUnit;
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${UNIT_SYMBOL[cal.unit]}`;
}

export function pixelDistance(
  x1: number, y1: number,
  x2: number, y2: number
): number {
  return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
}
