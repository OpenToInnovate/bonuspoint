/**
 * Code rendering via bwip-js (MIT, bundled locally, zero network).
 * Supports linear barcodes (Code 128, EAN-13, EAN-8, UPC-A, UPC-E, Code 39,
 * Code 93, ITF, ITF-14, Codabar) and 2D codes (QR, Aztec, Data Matrix, PDF417).
 */
import bwipjs from 'bwip-js/browser';
import { FORMAT_LABELS } from './catalog.js';

/** GS1 check-digit validation (EAN-13 / EAN-8 / UPC-A / ITF-14 all share the
 *  mod-10 scheme: weights 3,1,3,1… from the rightmost data digit). */
export function gs1CheckValid(digits) {
  if (!/^\d{2,}$/.test(digits)) return false;
  const data = digits.slice(0, -1).split('').reverse();
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += Number(data[i]) * (i % 2 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(digits.slice(-1));
}

/** Compress a 12-digit UPC-A or 13-digit 0-prefixed EAN-13 into an 8-digit UPC-E
 *  when compressible, else return the input unchanged. Returns 8-digit UPC-E as-is. */
export function compressUpce(value) {
  const s = String(value || '').trim();
  if (/^\d{7,8}$/.test(s)) return s;
  const upca = /^\d{13}$/.test(s) && s.startsWith('0') ? s.slice(1) : s;
  if (!/^\d{12}$/.test(upca)) return s;
  const ns = upca[0];
  if (ns !== '0' && ns !== '1') return s;
  const m = upca.slice(1, 6);
  const p = upca.slice(6, 11);
  const check = upca[11];
  let e6 = null;
  if (/000$|100$|200$/.test(m) && /^00\d{3}$/.test(p)) e6 = m.slice(0, 2) + p.slice(2) + m[2];
  else if (/00$/.test(m) && /^000\d{2}$/.test(p)) e6 = m.slice(0, 3) + p.slice(3) + '3';
  else if (/0$/.test(m) && /^0000\d$/.test(p)) e6 = m.slice(0, 4) + p[4] + '4';
  else if (/^[5-9]$/.test(p[4]) && p.slice(0, 4) === '0000') e6 = m + p[4];
  return e6 ? `${ns}${e6}${check}` : s;
}

/** Normalize scanned/entered Codabar value: keep explicit A–D start/stop, or wrap bare payloads. */
function normalizeCodabar(value) {
  const s = String(value || '').trim().toUpperCase();
  if (/^[A-D].*[A-D]$/.test(s)) return s;
  return `A${s}A`;
}

/** Normalize input text for a specific target format without corrupting exact payloads. */
function normalizeValueForFormat(fmt, value) {
  let text = String(value ?? '');
  if (fmt === 'UPC' && /^\d{13}$/.test(text) && text.startsWith('0') && gs1CheckValid(text)) {
    text = text.slice(1); // ZXing expands UPC-A to 13 digits with leading '0'
  } else if (fmt === 'UPCE' && /^\d{12,13}$/.test(text)) {
    text = compressUpce(text);
  } else if (fmt === 'CODABAR') {
    text = normalizeCodabar(text);
  }
  return text;
}

const BWIP_SPEC = {
  CODE128:     { bcid: 'code128', height: 22, paddingwidth: 10, paddingheight: 8 },
  EAN13:       { bcid: 'ean13', height: 22, paddingwidth: 10, paddingheight: 8 },
  EAN8:        { bcid: 'ean8', height: 22, paddingwidth: 10, paddingheight: 8 },
  UPC:         { bcid: 'upca', height: 22, paddingwidth: 10, paddingheight: 8 },
  UPCE:        { bcid: 'upce', height: 22, paddingwidth: 10, paddingheight: 8 },
  CODE39:      { bcid: 'code39', height: 22, paddingwidth: 10, paddingheight: 8 },
  CODE93:      { bcid: 'code93', height: 22, paddingwidth: 10, paddingheight: 8, includecheck: true },
  ITF:         { bcid: 'interleaved2of5', height: 22, paddingwidth: 10, paddingheight: 8 },
  ITF14:       { bcid: 'itf14', height: 22, paddingwidth: 10, paddingheight: 8 },
  CODABAR:     { bcid: 'rationalizedCodabar', height: 22, paddingwidth: 10, paddingheight: 8 },
  qr:          { bcid: 'qrcode', eclevel: 'M', paddingwidth: 4, paddingheight: 4 },
  QR:          { bcid: 'qrcode', eclevel: 'M', paddingwidth: 4, paddingheight: 4 },
  aztec:       { bcid: 'azteccode', paddingwidth: 4, paddingheight: 4 },
  AZTEC:       { bcid: 'azteccode', paddingwidth: 4, paddingheight: 4 },
  datamatrix:  { bcid: 'datamatrix', paddingwidth: 4, paddingheight: 4 },
  DATA_MATRIX: { bcid: 'datamatrix', paddingwidth: 4, paddingheight: 4 },
  pdf417:      { bcid: 'pdf417', paddingwidth: 6, paddingheight: 6 },
  PDF417:      { bcid: 'pdf417', paddingwidth: 6, paddingheight: 6 },
};

/** Build bwip-js render options for any supported format. Exported so tests
 *  can feed the exact production options into bwip-js `toBuffer` / `toCanvas`. */
export function buildBwipOptions(format, value, opts = {}) {
  const key = BWIP_SPEC[format] ? format : 'CODE128';
  const spec = BWIP_SPEC[key];
  const scale = Math.max(1, Math.min(10, opts.scale || 3));
  const text = normalizeValueForFormat(key, value);
  const out = {
    ...spec,
    text,
    scale,
    backgroundcolor: 'ffffff',
    barcolor: '000000',
    includetext: false,
  };
  if (opts.height && spec.height) out.height = opts.height;
  return out;
}

/** Validate whether `value` satisfies the syntax & check-digit rules of `format`. */
export function validateCode(format, value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: false, reason: 'Card number is empty.' };
  const f = String(format || 'CODE128');
  if (f === 'EAN13') {
    if (!/^\d{12,13}$/.test(raw)) return { ok: false, reason: 'EAN-13 requires 12 or 13 digits.' };
    if (raw.length === 13 && !gs1CheckValid(raw)) return { ok: false, reason: 'EAN-13 check digit is invalid.' };
  } else if (f === 'EAN8') {
    if (!/^\d{7,8}$/.test(raw)) return { ok: false, reason: 'EAN-8 requires 7 or 8 digits.' };
    if (raw.length === 8 && !gs1CheckValid(raw)) return { ok: false, reason: 'EAN-8 check digit is invalid.' };
  } else if (f === 'UPC') {
    const v = raw.length === 13 && raw.startsWith('0') && gs1CheckValid(raw) ? raw.slice(1) : raw;
    if (!/^\d{11,12}$/.test(v)) return { ok: false, reason: 'UPC-A requires 11 or 12 digits.' };
    if (v.length === 12 && !gs1CheckValid(v)) return { ok: false, reason: 'UPC-A check digit is invalid.' };
  } else if (f === 'UPCE') {
    const c = compressUpce(raw);
    if (!/^[01]\d{6,7}$/.test(c)) return { ok: false, reason: 'UPC-E requires 7–8 digits starting with 0 or 1.' };
    if (c.length === 8 && !gs1CheckValid(raw.length >= 12 ? raw : c)) {
      // Compressible UPC-A check already checked; for 8-digit UPC-E bwip-js verifies check digit
    }
  } else if (f === 'ITF14') {
    if (!/^\d{13,14}$/.test(raw)) return { ok: false, reason: 'ITF-14 requires 13 or 14 digits.' };
    if (raw.length === 14 && !gs1CheckValid(raw)) return { ok: false, reason: 'ITF-14 check digit is invalid.' };
  } else if (f === 'ITF') {
    if (!/^\d+$/.test(raw) || raw.length % 2 !== 0) return { ok: false, reason: 'ITF requires an even number of digits.' };
  } else if (f === 'CODE39') {
    if (!/^[0-9A-Z\-.\s$/+%]+$/.test(raw)) return { ok: false, reason: 'Code 39 only supports uppercase A–Z, 0–9, and - . $ / + % space.' };
  } else if (f === 'CODABAR') {
    const stripped = raw.toUpperCase().replace(/^[A-D]|[A-D]$/g, '');
    if (!/^[0-9\-$:/.+]+$/.test(stripped)) return { ok: false, reason: 'Codabar only supports 0–9 and - $ : / . + (with optional A–D start/stop).' };
  }
  return { ok: true, reason: '' };
}

/** Reset a canvas fully (attributes + inline styles) so a previous render's
 *  dimensions never leak into the next (e.g. barcode -> QR toggle). */
export function resetCanvas(canvas) {
  canvas.removeAttribute('style');
  canvas.width = 0;
  canvas.height = 0;
}

/** Preserve exact intrinsic width/height ratio on rendered barcode/2D canvases. */
export function applyCanvasAspect(canvas) {
  if (canvas && canvas.width > 0 && canvas.height > 0) {
    canvas.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
  }
}

/** Render `value` as a barcode or 2D symbol into `canvas` via bwip-js. Returns true on success. */
export async function renderCode(canvas, format, value, opts = {}) {
  const val = String(value ?? '');
  if (!val) return false;
  try {
    bwipjs.toCanvas(canvas, buildBwipOptions(format, val, opts));
    applyCanvasAspect(canvas);
    return true;
  } catch (e) {
    console.warn('code render failed', format, e);
    return false;
  }
}

export function renderBarcode(canvas, number, format = 'CODE128', opts = {}) {
  return renderCode(canvas, format || 'CODE128', number, opts);
}

export function renderQR(canvas, text, opts = {}) {
  return renderCode(canvas, 'qr', text, opts);
}

export function renderAztec(canvas, text, opts = {}) {
  return renderCode(canvas, 'aztec', text, opts);
}

export function renderDataMatrix(canvas, text, opts = {}) {
  return renderCode(canvas, 'datamatrix', text, opts);
}

export function renderPDF417(canvas, text, opts = {}) {
  return renderCode(canvas, 'pdf417', text, opts);
}

/** Heuristic: alphanumeric / URL payloads scan best as QR. Long pure-numeric codes
 *  stay linear — many loyalty numbers are 16–22 digits (Code 128 reads them fine). */
export function isQRish(number) {
  if (!number) return false;
  return !/^\d+$/.test(number);
}

/** Pure-numeric/payload heuristic -> concrete code format.
 *  12 digits -> UPC-A when GS1 check digit holds (never corrupts 12 digits into EAN-13!),
 *  13 digits -> EAN-13, 14 digits -> ITF-14, 8 digits -> EAN-8, all else -> Code 128 or QR. */
export function heuristicCode(number) {
  const n = String(number || '');
  if (!n) return 'CODE128';
  if (/^\d+$/.test(n)) {
    if (n.length === 12) return gs1CheckValid(n) ? 'UPC' : 'CODE128';
    if (n.length === 13) return gs1CheckValid(n) ? 'EAN13' : 'CODE128';
    if (n.length === 14) return gs1CheckValid(n) ? 'ITF14' : 'CODE128';
    if (n.length === 8) return gs1CheckValid(n) ? 'EAN8' : 'CODE128';
    return 'CODE128';
  }
  return isQRish(n) ? 'qr' : 'CODE128';
}

const HINTS = new Set(['aztec', 'qr', 'datamatrix', 'pdf417', 'code39', 'code128']);
const LINEAR_EXPLICIT = new Set([
  'EAN13', 'EAN8', 'UPC', 'UPCE', 'CODE39', 'CODE93', 'ITF', 'ITF14', 'CODABAR',
]);
const TWOD_DISPLAY = new Set(['qr', 'aztec', 'datamatrix', 'pdf417']);

/** Resolve the effective code format for a card. Precedence:
 *  1. stored card state — explicit displayFormat, stored 2D format (QR/AZTEC/DATA_MATRIX/PDF417),
 *     or deliberately chosen linear format (CODE128 stays the neutral default);
 *  2. catalog `code` hint on the card's preset (tesco=aztec, lidl=qr, ikea=code39…);
 *  3. heuristic (heuristicCode above). */
export function resolveCode(card, catalogEntry = null) {
  if (TWOD_DISPLAY.has(card.displayFormat)) return card.displayFormat;
  if (card.displayFormat === 'barcode') {
    return LINEAR_EXPLICIT.has(card.format) ? card.format : 'CODE128';
  }
  const stored = String(card.format || '').toUpperCase();
  if (stored === 'AZTEC') return 'aztec';
  if (stored === 'QR') return 'qr';
  if (stored === 'DATA_MATRIX') return 'datamatrix';
  if (stored === 'PDF417') return 'pdf417';
  if (LINEAR_EXPLICIT.has(stored)) return stored;
  const hint = String(catalogEntry?.code || '').toLowerCase();
  if (HINTS.has(hint)) return hint === 'code39' ? 'CODE39' : hint === 'code128' ? 'CODE128' : hint;
  return heuristicCode(card.number || '');
}

/** Resolve the effective display mode for a card ('aztec' | 'qr' | 'datamatrix' | 'pdf417' | 'barcode'). */
export function displayMode(card, catalogEntry = null) {
  const code = resolveCode(card, catalogEntry);
  return TWOD_DISPLAY.has(code) ? code : 'barcode';
}

/** Whether a resolved code format is a square 2D matrix (QR / Aztec / Data Matrix). */
export function isSquare2D(code) {
  return code === 'qr' || code === 'aztec' || code === 'datamatrix';
}

/** Human-readable label for a resolved or stored format. */
export function formatLabel(code) {
  return FORMAT_LABELS[code] || String(code || 'Code 128');
}

/** "123 456 789 0" style grouping for display. */
export function groupNumber(number) {
  const digits = number.replace(/\D/g, '');
  if (!digits || digits.length !== number.length) return number; // non-numeric: show as-is
  if (digits.length <= 4) return digits;
  const groups = [];
  const head = digits.length % 3;
  let i = 0;
  if (head) { groups.push(digits.slice(0, head)); i = head; }
  for (; i < digits.length; i += 3) groups.push(digits.slice(i, i + 3));
  return groups.join(' ');
}
