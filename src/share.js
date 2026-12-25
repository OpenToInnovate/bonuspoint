/**
 * Zero-cloud card sharing & device-to-device wallet transfer.
 * Single cards encode to `bp1:<base64url>` (and `#import=bp1:...` URLs whose
 * hash fragments are never transmitted to servers). Multi-card transfers use
 * native CompressionStream('deflate-raw') (`bpw1:`) with `bpw0:` fallback.
 */

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function packCard(card) {
  const out = {
    n: String(card.name || '').slice(0, 80),
    num: String(card.number || '').slice(0, 200),
    f: card.format || 'CODE128',
  };
  if (card.displayFormat) out.d = card.displayFormat;
  if (card.logo) out.l = card.logo;
  if (card.color) out.c = card.color;
  if (card.ink) out.i = card.ink;
  if (card.text) out.t = card.text;
  if (card.payload) out.p = String(card.payload).slice(0, 2000);
  if (card.category) out.cat = card.category;
  if (card.expiresAt) out.exp = card.expiresAt;
  // Share short emoji custom icons, never large base64 images or private pin/notes/photos/locations.
  if (typeof card.customIcon === 'string' && card.customIcon.length > 0 && card.customIcon.length <= 16 && !card.customIcon.startsWith('data:')) {
    out.ico = card.customIcon;
  }
  return out;
}

function unpackCard(raw) {
  if (!raw || typeof raw !== 'object' || !raw.n || !raw.num) return null;
  return {
    name: String(raw.n).slice(0, 80),
    number: String(raw.num).slice(0, 200),
    format: String(raw.f || 'CODE128'),
    ...(raw.d ? { displayFormat: raw.d } : {}),
    ...(raw.l ? { logo: String(raw.l).slice(0, 64) } : {}),
    color: raw.c || '#52525b',
    ink: raw.i || '#ffffff',
    text: raw.t || '#ffffff',
    ...(raw.p ? { payload: String(raw.p).slice(0, 2000) } : {}),
    ...(raw.cat ? { category: String(raw.cat) } : {}),
    ...(raw.exp ? { expiresAt: String(raw.exp) } : {}),
    ...(raw.ico ? { customIcon: String(raw.ico).slice(0, 16) } : {}),
  };
}

/** Encode a single card into a compact `bp1:...` share string. */
export function encodeCardShare(card) {
  const bytes = new TextEncoder().encode(JSON.stringify(packCard(card)));
  return `bp1:${toBase64Url(bytes)}`;
}

/** Decode a `bp1:...` string, `#import=bp1:...` hash, or full URL containing `#import=`. */
export function decodeCardShare(raw) {
  try {
    let s = String(raw || '').trim();
    const idx = s.indexOf('#import=');
    if (idx >= 0) s = s.slice(idx + 8);
    else if (s.startsWith('import=')) s = s.slice(7);
    s = decodeURIComponent(s);
    if (!s.startsWith('bp1:')) return null;
    const json = new TextDecoder().decode(fromBase64Url(s.slice(4)));
    return unpackCard(JSON.parse(json));
  } catch {
    return null;
  }
}

/** Build a private `#import=...` URL whose fragment never reaches HTTP servers. */
export function buildShareUrl(card, baseHref = (typeof location !== 'undefined' ? location.href : 'https://bonuspoint.app/')) {
  const clean = String(baseHref).split('#')[0].split('?')[0];
  return `${clean}#import=${encodeCardShare(card)}`;
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream unavailable');
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

/** Encode active wallet cards into a compressed `bpw1:` (or `bpw0:` fallback) transfer string. */
export async function encodeWalletTransfer(cards) {
  const packed = (cards || []).filter((c) => !c.archived).map(packCard);
  const rawBytes = new TextEncoder().encode(JSON.stringify(packed));
  try {
    const zipped = await deflateRaw(rawBytes);
    if (zipped) return `bpw1:${toBase64Url(zipped)}`;
  } catch {}
  return `bpw0:${toBase64Url(rawBytes)}`;
}

/** Decode a `bpw1:` or `bpw0:` wallet transfer string (or `#import=bpw...`) into card templates. */
export async function decodeWalletTransfer(raw) {
  try {
    let s = String(raw || '').trim();
    const idx = s.indexOf('#import=');
    if (idx >= 0) s = s.slice(idx + 8);
    s = decodeURIComponent(s);
    let jsonBytes;
    if (s.startsWith('bpw1:')) jsonBytes = await inflateRaw(fromBase64Url(s.slice(5)));
    else if (s.startsWith('bpw0:')) jsonBytes = fromBase64Url(s.slice(5));
    else return null;
    const arr = JSON.parse(new TextDecoder().decode(jsonBytes));
    if (!Array.isArray(arr)) return null;
    return arr.map(unpackCard).filter(Boolean);
  } catch {
    return null;
  }
}

/** Share a backup file via native OS Share Sheet when supported, else download directly. */
export async function shareBackupFile(content, filename, title = 'Bonus Point Backup', mime = 'application/json') {
  try {
    if (typeof File !== 'undefined' && navigator.share && navigator.canShare) {
      const file = new File([content], filename, { type: mime });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return 'shared';
      }
    }
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelled';
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
