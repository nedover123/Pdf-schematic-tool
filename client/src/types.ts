export type Tool =
  | 'select'
  | 'pan'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'circle'
  | 'text'
  | 'measure'
  | 'count'
  | 'stamp'
  | 'signature'
  | 'eraser'
  | 'edittext'
  | 'dimension'
  | 'overlay';

export type MeasureUnit = 'px' | 'mm' | 'cm' | 'm' | 'in' | 'ft';
export type LineStyle = 'solid' | 'dashed' | 'dotted';

export interface Calibration {
  pixelsPerUnit: number;
  unit: MeasureUnit;
}

export interface StampConfig {
  label: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
}

export interface UploadedFile {
  fileId: string;
  filename: string;
  url: string;
}
