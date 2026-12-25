/**
 * IndexedDB persistence. No server, no accounts — data never leaves the device.
 * Store: cards { id, name, color, format, number, notes, archived, createdAt, sort }
 */
import { CATALOG, CATEGORIES, FORMATS, identityOf } from './catalog.js';
import { mapScanFormat } from './scanner.js';

const DB_NAME = 'bonuspoint';
const DB_VERSION = 2;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cards')) {
        const store = db.createObjectStore('cards', { keyPath: 'id' });
        store.createIndex('archived', 'archived');
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings'); // keyed by string, value any
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => resolve(req?.result);
        t.onerror = () => reject(t.error);
      })
  );
}

/* ---------------- WebCrypto encrypted backup helpers ---------------- */
function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase, salt, iterations, usages) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto is unavailable in this browser');
  const rawKey = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    rawKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

/* ---------------- CSV / Catima parser ---------------- */
function parseCsvRows(text) {
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function csvToCards(csvText) {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) throw new Error('CSV backup has no data rows');
  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...names) => headers.findIndex((h) => names.includes(h));
  const iName = col('store', 'name', 'title', 'card', 'brand');
  const iNum = col('cardid', 'number', 'cardnumber', 'code', 'barcode', 'value');
  const iFmt = col('barcodetype', 'format', 'type', 'symbology');
  const iNotes = col('note', 'notes', 'comment');
  const iColor = col('headercolor', 'color');
  const iFav = col('starstatus', 'favorite', 'starred');
  const iArch = col('archive', 'archived');
  if (iName < 0 || iNum < 0) throw new Error('Unrecognized CSV columns');

  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const name = (cells[iName] || '').trim();
    const number = (cells[iNum] || '').trim();
    if (!name || !number) continue;
    const mapped = iFmt >= 0 && cells[iFmt] ? mapScanFormat(cells[iFmt]) : { format: 'CODE128', displayFormat: undefined };
    const preset = CATALOG.find((c) => c.name.toLowerCase() === name.toLowerCase() || c.id === name.toLowerCase());
    const idn = identityOf(preset);
    let color = idn.color;
    if (!preset && iColor >= 0 && cells[iColor]) {
      const rawColor = cells[iColor].trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(rawColor)) color = rawColor;
      else if (/^-?\d+$/.test(rawColor)) {
        // Android signed ARGB int (Catima export) -> #RRGGBB
        const hexRgb = (Number(rawColor) >>> 0).toString(16).padStart(8, '0').slice(2);
        color = `#${hexRgb}`;
      }
    }
    out.push({
      id: `csv-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      number,
      format: mapped.format,
      ...(mapped.displayFormat ? { displayFormat: mapped.displayFormat } : {}),
      color,
      ink: idn.ink,
      text: idn.text,
      logo: preset?.id || null,
      notes: iNotes >= 0 ? (cells[iNotes] || '').trim() : '',
      archived: iArch >= 0 ? /^(1|true|yes)$/i.test((cells[iArch] || '').trim()) : false,
      favorite: iFav >= 0 ? /^(1|true|yes)$/i.test((cells[iFav] || '').trim()) : false,
      sort: out.length,
      createdAt: Date.now(),
    });
  }
  return out;
}

export const db = {
  listCards: () => tx('cards', 'readonly', (s) => s.getAll()),
  getCard: (id) => tx('cards', 'readonly', (s) => s.get(id)),
  putCard: (card) => tx('cards', 'readwrite', (s) => s.put(card)),
  deleteCard: (id) => tx('cards', 'readwrite', (s) => s.delete(id)),
  clearCards: () => tx('cards', 'readwrite', (s) => s.clear()),

  getSetting: (key) => tx('settings', 'readonly', (s) => s.get(key)),
  putSetting: (key, value) => tx('settings', 'readwrite', (s) => s.put(value, key)),

  /** First active (non-archived) card with the same brand + number, or null.
   * brand matches by catalog logo id when known, else exact name (case-insensitive). */
  async findActiveDuplicate({ name, number, logo = null }) {
    const num = String(number || '').trim().toLowerCase();
    if (!num) return null;
    const nm = String(name || '').trim().toLowerCase();
    const cards = await this.listCards();
    const nameEq = (n) => String(n || '').trim().toLowerCase() === nm;
    return cards.find((c) => !c.archived
      && String(c.number || '').trim().toLowerCase() === num
      && (logo ? c.logo === logo || nameEq(c.name) : nameEq(c.name))) || null;
  },

  /** Groups of 2+ active cards sharing brand + number (surfaced, never auto-deleted). */
  async duplicateGroups() {
    const cards = (await this.listCards()).filter((c) => !c.archived);
    const byKey = new Map();
    for (const c of cards) {
      const key = `${String(c.logo || (c.name || '').trim().toLowerCase())}|${String(c.number || '').trim().toLowerCase()}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(c);
    }
    return [...byKey.values()].filter((g) => g.length > 1);
  },

  async export() {
    const cards = await this.listCards();
    return JSON.stringify({ app: 'bonuspoint', version: 1, exportedAt: new Date().toISOString(), cards }, null, 2);
  },

  async exportEncrypted(passphrase) {
    if (!passphrase || passphrase.length < 4) {
      throw new Error('Passphrase must be at least 4 characters');
    }
    const plain = await this.export();
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const iterations = 210_000;
    const key = await deriveAesKey(passphrase, salt, iterations, ['encrypt']);
    const cipherBuf = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(plain)
    );
    return JSON.stringify({
      app: 'bonuspoint',
      encrypted: true,
      version: 1,
      kdf: 'PBKDF2-SHA256',
      iterations,
      salt: toBase64(salt),
      iv: toBase64(iv),
      data: toBase64(new Uint8Array(cipherBuf)),
    }, null, 2);
  },

  async import(json) {
    const data = JSON.parse(json);
    if (data.app !== 'bonuspoint' || !Array.isArray(data.cards)) throw new Error('Not a Bonus Point backup');
    const cards = data.cards.map(normalizeCard).filter(Boolean);
    for (const card of cards) await this.putCard(card);
    return cards.length;
  },

  /** Import plain Bonus Point JSON, encrypted Bonus Point JSON, or Catima/standard CSV. */
  async importAuto(rawText, getPassphrase) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) throw new Error('Empty backup file');
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const data = JSON.parse(trimmed);
      if (data.app === 'bonuspoint' && data.encrypted) {
        const passphrase = typeof getPassphrase === 'function' ? await getPassphrase() : '';
        if (!passphrase) throw new Error('Passphrase cancelled');
        const salt = fromBase64(data.salt);
        const iv = fromBase64(data.iv);
        const cipher = fromBase64(data.data);
        const key = await deriveAesKey(passphrase, salt, Number(data.iterations) || 210_000, ['decrypt']);
        let plainBuf;
        try {
          plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
        } catch {
          throw new Error('Incorrect passphrase or corrupted backup');
        }
        return this.import(new TextDecoder().decode(plainBuf));
      }
      return this.import(trimmed);
    }
    const cards = csvToCards(trimmed).map(normalizeCard).filter(Boolean);
    for (const card of cards) await this.putCard(card);
    return cards.length;
  },
};

/* Defensive normalization for imported backups: a malformed or hand-edited
 * file must never crash the app (missing names/numbers, junk colors, huge
 * photo arrays, wrong types). */
const FORMATS_OK = new Set(FORMATS);
const DISPLAY_OK = new Set(['qr', 'barcode', 'aztec', 'datamatrix', 'pdf417']);
const CATEGORIES_OK = new Set(CATEGORIES.map((c) => c.id));

function normalizeBalance(b) {
  if (!b || typeof b !== 'object' || !Number.isFinite(b.amount)) return undefined;
  return {
    amount: Math.round(b.amount * 100) / 100,
    currency: typeof b.currency === 'string' && b.currency.trim() ? b.currency.trim().slice(0, 6) : '£',
    updatedAt: Number.isFinite(b.updatedAt) ? b.updatedAt : Date.now(),
  };
}

function normalizeLocations(locs) {
  if (!Array.isArray(locs)) return undefined;
  const clean = locs
    .filter((l) => l && Number.isFinite(l.lat) && Number.isFinite(l.lng)
      && l.lat >= -90 && l.lat <= 90 && l.lng >= -180 && l.lng <= 180)
    .slice(0, 25)
    .map((l) => {
      const out = {
        lat: l.lat,
        lng: l.lng,
        label: typeof l.label === 'string' ? l.label.slice(0, 60) : '',
      };
      if (typeof l.address === 'string' && l.address.trim()) {
        out.address = l.address.trim().slice(0, 120);
      }
      if (l.auto) out.auto = true;
      return out;
    });
  return clean.length ? clean : undefined;
}

const DATA_IMAGE_RE = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=._+-]+)*,/i;

export function normalizeCard(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const hex = (v, fb) => (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : fb);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const num = (v) => (Number.isFinite(v) ? v : undefined);
  const balance = normalizeBalance(c.balance);
  const locations = normalizeLocations(c.locations);
  const expiresAt = typeof c.expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.expiresAt) ? c.expiresAt : undefined;
  const pin = typeof c.pin === 'string' && c.pin.trim() ? c.pin.trim().slice(0, 32) : undefined;
  const category = CATEGORIES_OK.has(c.category) ? c.category : undefined;
  const rawLogoCandidate = typeof c.customLogo === 'string' ? c.customLogo : (typeof c.customIcon === 'string' ? c.customIcon : '');
  const customLogo = DATA_IMAGE_RE.test(rawLogoCandidate) && rawLogoCandidate.length <= 350_000
    ? rawLogoCandidate
    : undefined;
  return {
    id: typeof c.id === 'string' && c.id ? c.id.slice(0, 64) : `imp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name: str(c.name, 80),
    number: str(c.number, 200),
    format: FORMATS_OK.has(c.format) ? c.format : 'CODE128',
    ...(DISPLAY_OK.has(c.displayFormat) ? { displayFormat: c.displayFormat } : {}),
    ...(typeof c.payload === 'string' && c.payload ? { payload: str(c.payload, 2000) } : {}),
    color: hex(c.color, '#52525b'),
    ink: hex(c.ink, '#ffffff'),
    text: hex(c.text, '#ffffff'),
    logo: typeof c.logo === 'string' ? c.logo.slice(0, 64) : null,
    ...(customLogo ? { customLogo } : {}),
    ...(c.logoOptOut ? { logoOptOut: true } : {}),
    ...(typeof c.isVoucher === 'boolean' ? { isVoucher: c.isVoucher } : {}),
    ...(category ? { category } : {}),
    ...(balance ? { balance } : {}),
    ...(pin ? { pin } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(locations ? { locations } : {}),
    notes: str(c.notes, 5000),
    photos: Array.isArray(c.photos) ? c.photos.filter((p) => typeof p === 'string').slice(0, 20) : [],
    archived: Boolean(c.archived),
    favorite: Boolean(c.favorite),
    ...(Number.isFinite(c.starredAt) ? { starredAt: c.starredAt } : {}),
    sort: num(c.sort),
    createdAt: num(c.createdAt) ?? Date.now(),
    ...(Number.isFinite(c.lastUsedAt) ? { lastUsedAt: c.lastUsedAt } : {}),
  };
}

/** Sort cards with starred favorites pinned automatically to the top. */
export function sortCards(cards, mode = 'recent') {
  const copy = [...cards];
  copy.sort((a, b) => {
    const fa = a.favorite ? 1 : 0;
    const fb = b.favorite ? 1 : 0;
    if (fb !== fa) return fb - fa;
    if (fa && fb && mode !== 'custom') {
      const sa = a.starredAt || 0;
      const sb = b.starredAt || 0;
      if (sb !== sa) return sb - sa;
    }
    if (mode === 'az') return String(a.name || '').localeCompare(String(b.name || ''));
    if (mode === 'custom') return (a.sort ?? 0) - (b.sort ?? 0);
    return (b.lastUsedAt || b.createdAt || 0) - (a.lastUsedAt || a.createdAt || 0);
  });
  return copy;
}

/** Resolve a card's category from explicit field or catalog preset. */
export function effectiveCategory(card) {
  if (card?.category && CATEGORIES_OK.has(card.category)) return card.category;
  if (card?.logo) {
    const preset = CATALOG.find((c) => c.id === card.logo);
    if (preset?.category) return preset.category;
  }
  return card?.balance ? 'gift' : '';
}

/** Return true if a card is a voucher / gift card eligible for credit balance. */
export function isVoucherCard(card) {
  if (!card) return false;
  if (card.isVoucher === true) return true;
  if (card.isVoucher === false) return false;
  if (effectiveCategory(card) === 'gift') return true;
  return Boolean(card.balance && Number.isFinite(card.balance.amount));
}

/** Compute expiry urgency state for a `YYYY-MM-DD` date string. */
export function expiryStatus(expiresAt, nowMs = Date.now()) {
  if (!expiresAt || !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
    return { state: 'none', days: null, label: '' };
  }
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const expMs = Date.parse(`${expiresAt}T00:00:00Z`);
  const days = Math.round((expMs - todayMs) / 86_400_000);
  if (days < 0) return { state: 'expired', days, label: 'Expired' };
  if (days === 0) return { state: 'soon', days: 0, label: 'Expires today' };
  if (days <= 14) return { state: 'soon', days, label: `Expires in ${days}d` };
  return { state: 'ok', days, label: `Expires ${expiresAt}` };
}
