/**
 * Optional local-only app PIN lock (off by default).
 * Stores a salted SHA-256 hash in IndexedDB settings via WebCrypto.
 */

function hexOf(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hexOf(new Uint8Array(buf));
}

/** Create a `{ salt, hash }` PIN record for storage in IndexedDB `settings`. */
export async function createPinRecord(pin) {
  const clean = String(pin || '').trim();
  if (!/^\d{4,8}$/.test(clean)) throw new Error('PIN must be 4–8 digits');
  const saltBytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const salt = hexOf(saltBytes);
  const hash = await sha256Hex(`${salt}:${clean}`);
  return { salt, hash };
}

/** Verify a user-entered PIN against a stored `{ salt, hash }` record. */
export async function verifyPin(pin, record) {
  if (!record?.salt || !record?.hash) return false;
  const candidate = await sha256Hex(`${record.salt}:${String(pin || '').trim()}`);
  if (candidate.length !== record.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) {
    diff |= candidate.charCodeAt(i) ^ record.hash.charCodeAt(i);
  }
  return diff === 0;
}
