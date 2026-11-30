export const KINDS = [
  'PASSWORD',
  'OTP',
  'AADHAAR',
  'AADHAAR_VID',
  'PAN',
  'CARD',
  'CVV',
  'EMAIL',
  'PHONE',
  'UPI',
  'IFSC',
  'API_KEY',
  'FACE',
  'PERSON',
  'BIRTH_DATE',
  'GENDER',
  'ROLL_NUMBER',
  'ACCOUNT',
  'DETAIL',
  'ADDRESS',
] as const;

export type Kind = (typeof KINDS)[number];

export const SOURCES = ['dom', 'ocr', 'face', 'ner'] as const;

/** CSS pixels for DOM boxes, image pixels for boxes found in a screenshot. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Span {
  kind: Kind;
  source: (typeof SOURCES)[number];
  /** 0 to 1. */
  confidence: number;
  /** Text offsets, end exclusive. */
  start?: number | undefined;
  end?: number | undefined;
  box?: Box | undefined;
  /** Element handle. */
  domId?: string | undefined;
}
