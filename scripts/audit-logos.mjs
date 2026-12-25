// Logo coverage & authenticity audit: every catalog entry must have a bundled,
// authentic vector SVG asset (no <text>, no <image>, no <script>, valid viewBox).
// Run: node scripts/audit-logos.mjs
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogSrc = readFileSync(join(root, 'src', 'catalog.js'), 'utf8');
const catalogBlock = (catalogSrc.match(/export const CATALOG = \[([\s\S]*?)\n\];/) || [])[1] || catalogSrc;
const ids = [...catalogBlock.matchAll(/^\s*\{\s*id:\s*'([^']+)'/gm)].map((m) => m[1]);

let fail = 0;
let parser = null;
try {
  const { JSDOM } = await import('jsdom');
  parser = new (new JSDOM().window.DOMParser)();
} catch { /* jsdom missing: skip XML validation */ }

for (const id of ids) {
  const p = join(root, 'src', 'assets', 'logos', `${id}.svg`);
  if (!existsSync(p)) { console.error(`MISSING  ${id} (generic letter tile would show)`); fail++; continue; }
  const svg = readFileSync(p, 'utf8');
  if (/<text[\s>]/i.test(svg)) { console.error(`FAKETEXT ${id} (contains <text> element — real vector paths required)`); fail++; continue; }
  if (/<image[\s>]/i.test(svg)) { console.error(`RASTER   ${id} (contains embedded <image> element)`); fail++; continue; }
  if (/<script[\s>]/i.test(svg)) { console.error(`SCRIPT   ${id} (contains <script> element)`); fail++; continue; }
  const hasGeom = /<(path|polygon|circle|ellipse|rect|polyline)\b/i.test(svg);
  const fullColor = /data-fullcolor="1"/.test(svg);
  const tintable = /fill="#(?:ffffff|fff)"/i.test(svg);
  if (!hasGeom) { console.error(`EMPTY    ${id} (no vector geometry)`); fail++; continue; }
  if (!tintable && !fullColor) { console.error(`NOTINT   ${id} (no fill="#ffffff" to tint, nor full-colour flag)`); fail++; continue; }
  if (svg.length > 40_000) { console.warn(`LARGE    ${id} (${svg.length}B)`); }
  if (parser) {
    const doc = parser.parseFromString(svg, 'image/svg+xml');
    if (doc.querySelector('parsererror')) { console.error(`BADXML   ${id}`); fail++; continue; }
    const rootEl = doc.documentElement;
    const vb = rootEl.getAttribute('viewBox') || '';
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some(Number.isNaN) || parts[2] <= 0 || parts[3] <= 0) {
      console.error(`NOBOX    ${id} (invalid or missing viewBox="${vb}")`); fail++; continue;
    }
  }
}

const files = readdirSync(join(root, 'src', 'assets', 'logos'));
const orphans = files.filter((f) => f.endsWith('.svg') && !ids.includes(f.replace(/\.svg$/, '')));
for (const o of orphans) console.warn(`ORPHAN   ${o} (not in catalog)`);

console.log(fail === 0
  ? `OK: ${ids.length}/${ids.length} catalog brands have authentic vector logo assets.`
  : `FAIL: ${fail} of ${ids.length} brands failed the logo audit.`);
process.exit(fail === 0 ? 0 : 1);
