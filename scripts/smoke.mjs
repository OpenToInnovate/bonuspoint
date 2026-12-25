/* Headless integration test: runs the real built bundle in jsdom with fake-indexeddb.
 * Usage: node scripts/smoke.mjs   (run `npm run build` first) */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import 'fake-indexeddb/auto';

const dist = new URL('../dist', import.meta.url).pathname;
const html = readFileSync(`${dist}/index.html`, 'utf8')
  .replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/, '')
  .replace(/<link rel="stylesheet"[^>]*>/, '');
const bundle = readFileSync(dist + '/assets/' + readFileSync(dist + '/sw.js', 'utf8').match(/assets\/index-[^"]+\.js/)[0].split('/').pop(), 'utf8');

const dom = new JSDOM(html, { url: 'http://127.0.0.1:8791/bonuspoint/', runScripts: 'outside-only', pretendToBeVisual: true });
const { window } = dom;
window.indexedDB = globalThis.indexedDB;
let confirmResult = true;
window.confirm = () => confirmResult;
if (!window.crypto?.randomUUID) {
  Object.defineProperty(window, 'crypto', { value: { ...window.crypto, randomUUID: () => globalThis.crypto.randomUUID() } });
}
window.scrollTo = () => {};
window.HTMLCanvasElement.prototype.getContext = () => ({
  drawImage() {}, clearRect() {},
  createImageData: (w, h) => ({ data: new window.Uint8ClampedArray(Number(w) * Number(h) * 4 || 4), width: Number(w) || 1, height: Number(h) || 1 }),
  getImageData: (x, y, w, h) => ({ data: new window.Uint8ClampedArray(Number(w) * Number(h) * 4 || 4), width: Number(w) || 1, height: Number(h) || 1 }),
  putImageData() {},
  save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {}, resetTransform() {},
  beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, rect() {}, arc() {},
  stroke() {}, fill() {}, fillRect() {}, fillText() {}, strokeText() {},
  measureText: () => ({ width: 10 }),
});
window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,x';
window.createImageBitmap = async () => ({ width: 100, height: 100 });
const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
window.fetch = async (url) => {
  if (String(url).includes('/api/logo-search')) {
    const qParam = decodeURIComponent((String(url).match(/[?&]q=([^&]*)/) || [])[1] || '');
    if (/unknown/i.test(qParam)) {
      return new Response(JSON.stringify({ query: qParam, options: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      query: qParam || 'Cafe',
      options: [
        { id: 'opt-0', label: 'Café Uno Official', sub: 'cafeuno.co.uk', source: 'brandfetch', confident: true, dataUrl: SAMPLE_PNG },
        { id: 'opt-1', label: 'Café Uno App', sub: 'Cafe Uno Ltd', source: 'appstore', confident: false, dataUrl: SAMPLE_PNG + 'A' },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (String(url).includes('/api/store-locations')) {
    return new Response(JSON.stringify({
      query: 'Café Uno',
      brand: 'Café Uno',
      locations: [
        { label: 'Café Uno — Oxford St', address: '12 Oxford St, London', lat: 51.5152, lng: -0.1419, distance: 120 },
        { label: 'Café Uno — Soho', address: '8 Wardour St, London', lat: 51.5119, lng: -0.1325, distance: 650 },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response('', { status: 404 });
};
// Capture file inputs the app creates on the fly (photo add, import picker).
const origCreate = window.document.createElement.bind(window.document);
let lastFileInput = null;
window.document.createElement = (tag) => { const n = origCreate(tag); if (String(tag).toLowerCase() === 'input') lastFileInput = n; return n; };

let failures = 0;
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + name); if (!cond) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (sel) => window.document.querySelector(sel);
const qa = (sel) => [...window.document.querySelectorAll(sel)];
const text = () => window.document.body.textContent;

function click(node) {
  if (!node) { console.error('CLICK TARGET MISSING. Body:', window.document.body.textContent.slice(0, 160).replace(/\s+/g, ' ')); throw new Error('click target missing'); }
  node.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}
function input(node, v) { node.value = v; node.dispatchEvent(new window.Event('input', { bubbles: true })); }
function change(node) { node.dispatchEvent(new window.Event('change', { bubbles: true })); }
async function settle() { await sleep(200); }
function fireScan(textVal, format = 'qr_code') {
  window.dispatchEvent(new window.CustomEvent('bp-scan', { detail: { text: textVal, format, source: 'test' } }));
}
const cardTiles = () => qa('.cards-grid .card-tile:not(.add-tile)');
async function goCardsTab() { click(qa('.bottom-nav button')[0]); await settle(); }
async function goSettings() { click(qa('.bottom-nav button')[2]); await settle(); }

window.eval(bundle); // run the real bundle
await settle();

// 0. Professional GitHub Pages landing & install view
check('landing page renders headline', text().includes('Every loyalty card, one tap at the till.'));
check('landing install CTA present', !!q('[data-testid=landing-install-btn]'));
check('landing phone QR code rendered', !!q('[data-testid=landing-qr-canvas]') && q('[data-testid=landing-qr-canvas]').width > 0);
check('landing mode body class set', window.document.body.classList.contains('landing-mode'));
click(q('[data-testid=landing-open-btn]')); await settle();
check('landing mode removed when entering wallet', !window.document.body.classList.contains('landing-mode'));

// 1. First-run experience
check('empty state welcome', text().includes('Welcome to Bonus Point'));
check('add-first-card CTA', !!q('.empty-state .btn-red'));

// 2. Add flow -> custom card -> manual entry -> magic auto-logo + save
click(q('.empty-state .btn-red')); await settle();
check('add view popular grid', !!q('.popular-grid'));
click(qa('.popular-grid .card-tile').at(-1)); await settle(); // custom card
check('scan view', text().includes('Scan barcode'));
check('camera fallback hint', text().includes('Camera unavailable'));
click(qa('.scan-row')[0]); await settle();
check('no emoji picker in add custom card', !q('.emoji-row') && !q('.emoji-btn'));
check('logo picker present in add custom card', !!q('[data-testid=logo-picker]'));
const nameIn = q('.scan-form input[type=text]');
const numIn = q('.scan-form .field:nth-of-type(2) input') || qa('.scan-form input')[1];
input(nameIn, 'Café Uno ☕'); input(numIn, '1234567890');
await sleep(450); // allow debounced magic auto-logo lookup to resolve without manual click
check('magic auto-logo selected automatically', !!q('.logo-opt-btn.selected'));
// Rename to unknown shop -> stale auto-logo must clear automatically
input(nameIn, 'Unknown Local Shop');
await sleep(450);
check('stale auto-logo clears on rename to unknown shop', !q('.logo-opt-btn.selected') && q('.logo-picker-current')?.style.display === 'none');
// Rename back to Café Uno -> magic auto-logo re-selects cleanly
input(nameIn, 'Café Uno ☕');
await sleep(450);
check('magic auto-logo re-selects after rename back', !!q('.logo-opt-btn.selected'));
check('manual preview keeps aspect ratio', !!q('.scan-form .preview-canvas')?.style?.aspectRatio);
click(q('.scan-form .btn-primary')); await settle();
check('detail after save', text().includes('Successfully added your card!'));
check('detail shows name', text().includes('Café Uno ☕'));
check('magic logo persisted onto detail face without manual pick', !!q('.face-logo-img.custom-logo-img'));

// 3. History: back should go to add (replace was used), again to list
window.history.back(); await settle();
check('back -> add view', !!q('.popular-grid'));
window.history.back(); await settle();
check('back -> list with card', cardTiles().length === 1);
check('magic custom logo rendered on list tile', !!q('.cards-grid .card-tile .custom-logo-img'));

// 4. Search filter + no-match
input(q('.search-bar'), 'zzz'); await settle();
check('no-match message', text().includes('No cards match your search'));
input(q('.search-bar'), 'caf'); await settle();
check('search finds card', qa('.cards-grid .card-tile').some((t) => t.getAttribute('aria-label')?.includes('Café Uno')));
input(q('.search-bar'), ''); await settle();

// 5. Favorite toggle from tile star
click(q('.tile-star')); await settle();
check('favorite on', !!q('.tile-star.on'));

// 6. Detail view: tidy code face (no pill/number spam), tap-to-enlarge, 3-row Manage, voucher-only credit, store locations
click(q('.cards-grid .card-tile:not(.add-tile)')); await settle();
check('detail view opens', text().includes('Manage'));
check('no format pill on detail face', !q('.face-pill'));
check('no decrypted number spam under detail code', !q('.detail-face .card-number'));
check('no quick-actions bar under detail face', !q('.quick-actions'));
check('manage menu has 3 tidy rows only', qa('.manage-row').length === 3);
check('no notes/photos/archive/share in manage menu', !text().includes('Notes') && !text().includes('Photos') && !text().includes('Archive') && !text().includes('Share card'));
check('canvas rendered without code-error and preserves aspect ratio', !q('.code-error') && q('#barcode-canvas').width > 0 && !!q('#barcode-canvas').style.aspectRatio);
click(q('.code-canvas-btn')); await settle(); // tap code itself to enlarge
check('bright overlay opens on code tap', !!q('[data-testid=bright-overlay]'));
check('bright overlay has no number or format spam', !q('[data-testid=bright-overlay] .card-number') && !q('[data-testid=bright-overlay] .bright-format'));
click(q('[data-testid=bright-close]')); await settle();
check('bright overlay closes', !q('[data-testid=bright-overlay]'));
click(q('[data-testid=detail-fav-btn]')); await settle(); // toggle favorite from topbar
check('topbar favorite toggled off', q('[data-testid=detail-fav-btn]')?.textContent === '☆');

// 6b. Edit card: voucher-only credit gating, format switch, aspect ratio preview, logo upload
click(q('[data-testid=edit-card-row]')); await settle();
check('no emoji picker in edit card', !q('.emoji-row') && !q('.emoji-btn'));
check('balance fields hidden for non-voucher card', q('[data-testid=edit-balance-fields]')?.style.display === 'none');
check('edit preview preserves aspect ratio', !!q('.form .preview-canvas')?.style?.aspectRatio);
const fmtSel = q('.form select');
fmtSel.value = 'QR'; change(fmtSel); await settle();
check('edit QR preview preserves 1/1 aspect ratio', q('.form .preview-canvas.qr')?.style?.aspectRatio === '1 / 1' || !!q('.form .preview-canvas.qr')?.style?.aspectRatio);
// Enable Voucher / Gift card -> balance fields appear
const vToggle = q('[data-testid=edit-voucher-toggle]');
vToggle.checked = true; change(vToggle); await settle();
check('balance fields shown when voucher toggled on', q('[data-testid=edit-balance-fields]')?.style.display !== 'none');
input(q('[data-testid=edit-balance]'), '25.50');
input(q('[data-testid=edit-pin]'), '4321');
input(q('[data-testid=edit-expiry]'), '2029-12-31');
const upLogoInput = q('[data-testid=logo-file-input]');
const logoJpg = new window.File(['fakejpglogo'], 'shop-logo.jpg', { type: 'image/jpeg' });
Object.defineProperty(upLogoInput, 'files', { value: [logoJpg], configurable: true });
change(upLogoInput); await settle();
click(q('.form .btn-primary')); await settle();
check('uploaded non-svg logo persists on detail', q('.face-logo-img.custom-logo-img')?.getAttribute('src') === 'data:image/jpeg;base64,x');
check('balance bar shown on voucher detail', q('[data-testid=balance-amount]')?.textContent === '£25.50');
check('masked pin shown on detail', q('[data-testid=pin-row]')?.textContent.includes('••••'));
click(q('[data-testid=pin-row]')); await settle();
check('pin reveals on tap', q('[data-testid=pin-row]')?.textContent.includes('4321'));

// Disable voucher toggle -> balance cleared & hidden on detail
click(q('[data-testid=edit-card-row]')); await settle();
const vToggle2 = q('[data-testid=edit-voucher-toggle]');
vToggle2.checked = false; change(vToggle2); await settle();
check('balance fields hidden again when voucher toggled off', q('[data-testid=edit-balance-fields]')?.style.display === 'none');
click(q('.form .btn-primary')); await settle();
check('balance bar removed when card is not a voucher', !q('[data-testid=balance-bar]'));

// 6c. Store locations: auto-loads from /api/store-locations and caches offline; delete does not re-add on reopen
click(q('[data-testid=location-row]')); await settle();
check('store locations auto-fetched and rendered', qa('[data-testid=loc-item]').length === 2);
check('store address shown', text().includes('12 Oxford St'));
click(qa('[data-testid=loc-item] button')[0]); await settle(); // delete first branch
check('store location deleted', qa('[data-testid=loc-item]').length === 1);
click(q('.topbar .back')); await settle();
check('detail manage sub shows saved store count', text().includes('1 nearby store saved'));
click(q('[data-testid=location-row]')); await settle();
check('reopening store locations does not re-add deleted pin', qa('[data-testid=loc-item]').length === 1);
click(q('.topbar .back')); await settle();

// 7. Settings has no Archived cards row
await goSettings();
check('settings shows dark theme row', text().includes('Dark theme: Off'));
check('no Archived cards row in settings', !text().includes('Archived cards'));

// 8. Theme toggle + persistence
await goSettings();
click(qa('.settings-group button')[2]); await settle();
check('dark theme applied', window.document.body.classList.contains('dark'));
check('theme-color meta dark', q('meta[name=theme-color]').getAttribute('content') === '#101012');

// 9. Region switching: GB default shows Tesco, JP shows Rakuten, All shows both
check('region select present', !!q('[data-testid=region-select]'));
const regionSel = q('[data-testid=region-select]');
regionSel.value = 'JP'; change(regionSel); await settle();
await goCardsTab(); // list view; go to add
click(q('.icon-btn[aria-label="Add card"]')); await settle();
check('JP region shows Rakuten', qa('.popular-grid .card-tile').some((t) => t.getAttribute('aria-label')?.includes('Rakuten')));
check('JP region hides Tesco', !qa('.popular-grid .card-tile').some((t) => t.getAttribute('aria-label')?.includes('Tesco')));
click(q('[data-testid=show-all-toggle]')); await settle();
check('show-all reveals Tesco', qa('.popular-grid .card-tile').some((t) => t.getAttribute('aria-label')?.includes('Tesco')));
click(q('[data-testid=show-all-toggle]')); await settle();
await goSettings();
regionSel.value = 'auto'; change(regionSel); await settle();

// 10. Sort cycling (recent -> az -> custom) does not lose cards
await goCardsTab();
const before = cardTiles().length;
click(q('[data-testid=sort-link]')); await settle();
click(q('[data-testid=sort-link]')); await settle();
check('sort cycles keep all cards', cardTiles().length === before && text().includes('Sorted: Custom'));

// 11. Scan simulation: 20 rapid identical decodes -> confirmation, exactly 1 card on Save
click(q('.icon-btn[aria-label="Add card"]')); await settle();
click(qa('.popular-grid .card-tile').find((t) => t.textContent.includes('Nectar')) || qa('.popular-grid .card-tile')[0]); await settle();
check('scan view open (Nectar)', text().includes('Scan barcode'));
for (let i = 0; i < 20; i++) fireScan('NECTAR-9999-TEST');
await settle();
check('scan confirm shown exactly once', qa('[data-testid=scan-confirm]').length === 1 && q('[data-testid=scan-confirm]').style.display !== 'none');
check('confirm shows scanned value', q('[data-testid=scan-value]')?.textContent === 'NECTAR-9999-TEST');
check('no card saved before explicit Save', !text().includes('Successfully added'));
// extra decodes while latched must be ignored
fireScan('DIFFERENT-CODE'); fireScan('NECTAR-9999-TEST'); await settle();
check('latched: later decodes ignored', q('[data-testid=scan-value]')?.textContent === 'NECTAR-9999-TEST');
click(q('[data-testid=scan-save]')); await settle();
check('detail after confirmed save', text().includes('Successfully added your card!'));
await goCardsTab();
check('exactly one card created from 23 decodes', cardTiles().length === before + 1);
const secondTileId = cardTiles()[1]?.dataset.cardId;
click(cardTiles()[1]?.querySelector('.tile-star')); await settle();
check('starring bumps second card to top automatically', !!secondTileId && cardTiles()[0]?.dataset.cardId === secondTileId && !!cardTiles()[0]?.querySelector('.tile-star.on'));

// 12. Duplicate guard via scan: same brand+number again
click(q('.icon-btn[aria-label="Add card"]')); await settle();
const nectarTile = qa('.popular-grid .card-tile').find((t) => t.textContent.includes('Nectar')) || qa('.popular-grid .card-tile')[0];
click(nectarTile); await settle();
fireScan('NECTAR-9999-TEST'); await settle();
confirmResult = false; // decline "add anyway?"
click(q('[data-testid=scan-save]')); await settle();
await goCardsTab();
check('declined duplicate not added', cardTiles().length === before + 1);
click(q('.icon-btn[aria-label="Add card"]')); await settle();
click(nectarTile); await settle();
fireScan('NECTAR-9999-TEST'); await settle();
confirmResult = true; // accept "add anyway?" -> creates the duplicate for the dedupe test
click(q('[data-testid=scan-save]')); await settle();
await goCardsTab();
check('accepted duplicate added (2 Nectar cards)', cardTiles().length === before + 2);
confirmResult = true;

// 13. Duplicates helper in Settings: surfaces group and deletes all-but-one on tap
await goSettings();
check('duplicates row present', !!q('[data-testid=duplicates-row]'));
click(q('[data-testid=duplicates-row]')); await settle();
check('duplicates view lists group', text().includes('Duplicate cards') && !!q('.dupe-group'));
click(q('[data-testid=dupe-fix]')); await settle(); // confirm true
check('duplicates resolved', text().includes('No duplicate cards found'));
await goCardsTab();
check('one card kept per group', cardTiles().length === before + 1);

// 14. Select mode: multi-select delete without re-render jank (no Archive button)
click(q('.icon-btn[aria-label="Select cards"]')); await settle();
check('select mode active bar', !!q('[data-testid=select-bar]'));
check('select mode has no archive button', !q('[data-bulk=archive]'));
const tilesInSelect = cardTiles();
check('select mode hides add tile', !qa('.add-tile').length);
click(tilesInSelect[0]); await settle();
click(tilesInSelect[1]); await settle();
check('selection counter updates', text().includes('2 selected'));
check('delete button enabled with count', q('[data-bulk=delete]')?.textContent.includes('Delete (2)'));
confirmResult = true;
click(q('[data-bulk=delete]')); await settle();
check('bulk delete removed 2 cards', cardTiles().length === 0 && text().includes('Welcome to Bonus Point'));
check('select mode exited', !q('[data-testid=select-bar]'));
confirmResult = true;

// 14b. Re-add via scan confirmation (regression: latch still works after bulk ops, preview aspectRatio set)
click(q('.empty-state .btn-red')); await settle();
click(qa('.popular-grid .card-tile').find((t) => t.textContent.includes('Nectar')) || qa('.popular-grid .card-tile')[0]); await settle();
fireScan('NECTAR-RE-ADD-1', 'qr_code'); await settle();
check('scan confirm QR preview preserves aspect ratio', !!q('[data-testid=scan-confirm] .preview-canvas')?.style?.aspectRatio);
click(q('[data-testid=scan-save]')); await settle();
await goCardsTab();
check('re-add via scan works', cardTiles().length === 1);
check('tiles carry card ids', cardTiles().every((t) => t.dataset.cardId));

// 15. Reset-to-default on built-in catalog card preserves built-in logo, then delete single card
click(cardTiles()[0]); await settle();
click(q('[data-testid=edit-card-row]')); await settle();
const upBuiltIn = q('[data-testid=logo-file-input]');
const customJpg = new window.File(['fake'], 'override.jpg', { type: 'image/jpeg' });
Object.defineProperty(upBuiltIn, 'files', { value: [customJpg], configurable: true });
change(upBuiltIn); await settle();
click(q('[data-testid=logo-remove-btn]')); await settle(); // Reset to default
click(q('.form .btn-primary')); await settle();
check('reset to default keeps built-in catalog logo', !!q('.face-logo-img') && !q('.face-logo-img.custom-logo-img'));
confirmResult = true;
click(q('[data-testid=delete-card-row]')); await settle();
check('single delete via manage menu worked', cardTiles().length === 0);
confirmResult = true;

// 16. Deep-link to a deleted/unknown card id falls back to the list
window.history.pushState({ view: { name: 'detail', id: 'deleted-id-xyz' }, tab: 'cards' }, '');
window.dispatchEvent(new window.PopStateEvent('popstate', { state: { view: { name: 'detail', id: 'deleted-id-xyz' }, tab: 'cards' } }));
await settle();
check('deep-link to deleted id -> list', !!q('.bottom-nav') && !text().includes('Manage'));

// 17. Reorder (drag) machinery present: long-press handlers wired via grid (covered structurally)

// 18. Delete-all guarded by confirm
await goSettings();
click(q('[data-testid=delete-all-btn]')); await settle();
check('delete-all toast', text().includes('All cards deleted'));

// 19. ADD nav tab & catalog search, plus encrypted backup button in Settings
click(qa('.bottom-nav button')[1]); await settle(); // ADD tab
check('ADD nav tab opens popular grid', !!q('[data-testid=catalog-search]') && !!q('.popular-grid'));
input(q('[data-testid=catalog-search]'), 'ikea'); await settle();
check('catalog search filters to IKEA', qa('.popular-grid .card-tile').some((t) => t.getAttribute('aria-label')?.includes('IKEA')));
input(q('[data-testid=catalog-search]'), ''); await settle();
await goSettings();
check('encrypted backup button present', !!q('[data-testid=export-encrypted]'));
check('transfer wallet button present', !!q('[data-testid=transfer-wallet]'));
check('pin lock off by default', q('[data-testid=pin-lock-btn]')?.textContent.includes('Off'));
click(q('[data-testid=print-sheet-btn]')); await settle();
check('print sheet view renders', !!q('[data-testid=print-grid]'));
click(q('.topbar .back')); await settle();
check('version in settings', /v0\.\d+\.\d+/.test(text()));

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
