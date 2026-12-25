/**
 * Client-side Apple Wallet (.pkpass) importer using fflate (MIT).
 * Extracts pass.json + optional logo without sending anything over the network.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { CATALOG } from './catalog.js';

const PK_FORMAT_MAP = {
  PKBarcodeFormatQR: { format: 'QR', displayFormat: 'qr' },
  PKBarcodeFormatAztec: { format: 'AZTEC', displayFormat: 'aztec' },
  PKBarcodeFormatPDF417: { format: 'PDF417', displayFormat: 'pdf417' },
  PKBarcodeFormatCode128: { format: 'CODE128', displayFormat: 'barcode' },
};

function rgbToHex(val, fallback) {
  if (!val || typeof val !== 'string') return fallback;
  if (/^#[0-9a-f]{3,8}$/i.test(val.trim())) return val.trim();
  const m = /rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i.exec(val);
  if (!m) return fallback;
  const hex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function collectPassNotes(pass) {
  const lines = [];
  if (pass.description && pass.organizationName && pass.description !== pass.organizationName) {
    lines.push(pass.description);
  }
  const style = pass.storeCard || pass.generic || pass.coupon || pass.eventTicket || pass.boardingPass;
  if (style) {
    for (const group of ['primaryFields', 'secondaryFields', 'auxiliaryFields', 'backFields']) {
      for (const f of style[group] || []) {
        if (f?.label && f?.value != null) lines.push(`${f.label}: ${f.value}`);
      }
    }
  }
  return lines.join('\n').slice(0, 5000);
}

/** Parse a `.pkpass` Uint8Array or ArrayBuffer into a Bonus Point card object. */
export function parsePkPassBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const files = unzipSync(bytes);
  const passEntry = Object.keys(files).find((k) => k === 'pass.json' || k.endsWith('/pass.json'));
  if (!passEntry) throw new Error('Invalid .pkpass file (missing pass.json)');
  const pass = JSON.parse(strFromU8(files[passEntry]));

  const barcode = (Array.isArray(pass.barcodes) && pass.barcodes[0]) || pass.barcode;
  if (!barcode?.message) throw new Error('Pass does not contain a scannable barcode');

  const mapped = PK_FORMAT_MAP[barcode.format] || { format: 'CODE128', displayFormat: 'barcode' };
  const name = String(pass.organizationName || pass.description || 'Wallet Pass').trim().slice(0, 80);
  const number = String(barcode.altText || barcode.message).trim().slice(0, 200);
  const payload = barcode.altText && barcode.altText !== barcode.message
    ? String(barcode.message).slice(0, 2000) : undefined;

  const lower = name.toLowerCase();
  const preset = CATALOG.find((c) => c.name.toLowerCase() === lower || c.id === lower || lower.includes(c.id));

  const color = preset?.color || rgbToHex(pass.backgroundColor, '#52525b');
  const text = preset?.text || rgbToHex(pass.foregroundColor, '#ffffff');
  const ink = preset?.ink || '#ffffff';

  let customLogo;
  if (!preset) {
    const logoKey = ['logo@2x.png', 'logo.png', 'icon@2x.png', 'icon.png']
      .map((target) => Object.keys(files).find((k) => k === target || k.endsWith(`/${target}`)))
      .find(Boolean);
    if (logoKey && files[logoKey].length > 0 && files[logoKey].length <= 80_000) {
      customLogo = `data:image/png;base64,${bytesToBase64(files[logoKey])}`;
    }
  }

  let expiresAt;
  if (typeof pass.expirationDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(pass.expirationDate)) {
    expiresAt = pass.expirationDate.slice(0, 10);
  }

  return {
    name,
    number,
    format: mapped.format,
    displayFormat: mapped.displayFormat,
    ...(payload ? { payload } : {}),
    color,
    ink,
    text,
    logo: preset?.id || null,
    ...(customLogo ? { customLogo } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    category: preset?.category || (pass.coupon ? 'gift' : pass.storeCard ? '' : 'membership'),
    notes: collectPassNotes(pass),
  };
}
