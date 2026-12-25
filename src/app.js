/**
 * Bonus Point — app shell & views (vanilla JS, hash-less view switching).
 */
import { db, effectiveCategory, expiryStatus, isVoucherCard, normalizeCard, sortCards } from './db.js';
import { CATALOG, CATEGORIES, FORMATS, FORMAT_LABELS, REGION_LABELS, identityOf } from './catalog.js';
import { logoSrc, hasLogo } from './logos.js';
import { fetchLogoSuggestions, findCatalogLogoMatch } from './logo-search.js';
import { fetchStoreLocations, mergeStoreLocations } from './store-locations.js';
import { regionMatches, detectRegion, REGIONS } from './region.js';
import {
  renderCode, resetCanvas, resolveCode, groupNumber,
  validateCode, isSquare2D, formatLabel,
} from './barcode.js';
import { startScan, mapScanFormat, normalizeScannedValue, decodeImageFile } from './scanner.js';
import {
  decodeCardShare, encodeWalletTransfer, decodeWalletTransfer, shareBackupFile,
} from './share.js';
import { parsePkPassBytes } from './pkpass.js';
import { matchCardPrefix } from './prefixes.js';
import { distanceMeters, findNearbyCards, formatDistance, getCurrentPositionOnce, hasGrantedGeoPermission } from './geo.js';
import { createPinRecord, verifyPin } from './lock.js';
import { isAppInstalled, shouldShowLanding, triggerInstall } from './install.js';
import { renderLanding } from './landing.js';
import './styles.css';

let app = document.getElementById('app'); // views append here; render() swaps hosts
let toastTimer = null;
let activeCleanup = null; // e.g. camera + wake-lock teardown

/* First character safe for surrogate pairs (emoji / unicode names). */
const firstChar = (s) => [...String(s || '?').trim()][0] || '?';

const state = {
  tab: 'cards',          // cards | add | settings
  view: { name: shouldShowLanding() ? 'landing' : 'list' }, // { name, ...params }
};

/* UI-only state (not persisted cards) */
let searchQuery = '';
let catalogQuery = '';
let activeCategory = 'all';
let showAllRegions = false;
let sessionUnlocked = localStorage.getItem('bp-has-pin') !== '1';
let cachedNearby = null; // { card, distance, label } | null
let nearbyChecked = false;

/* History integration: every view change pushes a history entry so the
 * browser / Android hardware back button walks the view stack instead of
 * exiting the app. */
const TAB_OF_VIEW = { list: 'cards', add: 'add', settings: 'settings' };
function navigate(view, { replace = false } = {}) {
  if (TAB_OF_VIEW[view.name]) state.tab = TAB_OF_VIEW[view.name];
  state.view = view;
  const entry = { view, tab: state.tab };
  if (replace) history.replaceState(entry, '');
  else history.pushState(entry, '');
  render();
}

window.addEventListener('popstate', (e) => {
  const s = e.state;
  state.view = s?.view?.name ? s.view : { name: 'list' };
  state.tab = s?.tab || TAB_OF_VIEW[state.view.name] || 'cards';
  render();
});

async function effectiveRegion() {
  const stored = await db.getSetting('region');
  return stored && stored !== 'auto' ? stored : detectRegion();
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v; // only ever fed our own markup
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null) node.append(c);
  return node;
}

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: 'toast' }, [msg]);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 2200);
}

function uid() { return crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()); }

function formatToDisplay(fmt) {
  const f = String(fmt || '').toUpperCase();
  if (f === 'QR') return 'qr';
  if (f === 'AZTEC') return 'aztec';
  if (f === 'DATA_MATRIX') return 'datamatrix';
  if (f === 'PDF417') return 'pdf417';
  return 'barcode';
}

function isLightHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 205;
}

function autoTextColor(hex) {
  return isLightHex(hex) ? '#18181b' : '#ffffff';
}

function requestPersistQuietly() {
  try { navigator.storage?.persist?.().catch(() => {}); } catch {}
}

function tileVisual(c, fallbackCls = 'tile-letter', logoCls = 'tile-logo') {
  const customImg = c.customLogo || (typeof c.customIcon === 'string' && c.customIcon.startsWith('data:image/') ? c.customIcon : '');
  if (customImg) {
    return el('img', { class: `${logoCls} custom-logo-img`, src: customImg, alt: '', draggable: 'false' });
  }
  const brand = logoImg(c.logo, c.ink, logoCls);
  if (brand) return brand;
  return el('div', { class: fallbackCls, style: `color:${c.text || '#fff'}` }, [firstChar(c.name)]);
}

const attemptedAutoLogo = new Set();

async function autoEnrichCardLogo(cardId) {
  if (!cardId || attemptedAutoLogo.has(cardId)) return false;
  const latest = await db.getCard(cardId);
  if (!latest || latest.logo || latest.customLogo || latest.logoOptOut) return false;
  attemptedAutoLogo.add(cardId);

  const catalogMatch = findCatalogLogoMatch(latest.name);
  if (catalogMatch) {
    const useMatchColor = !latest.color || latest.color === '#52525b';
    await db.putCard({
      ...latest,
      logo: catalogMatch.id,
      ...(useMatchColor ? {
        color: catalogMatch.color || '#52525b',
        ink: catalogMatch.ink || '#ffffff',
        text: catalogMatch.text || autoTextColor(catalogMatch.color || '#52525b'),
      } : {}),
      ...(latest.category ? {} : { category: catalogMatch.category }),
    });
    if (state.view.name === 'list' || (state.view.name === 'detail' && state.view.id === cardId)) render();
    return true;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    attemptedAutoLogo.delete(cardId);
    return false;
  }

  try {
    const region = await effectiveRegion();
    const res = await fetchLogoSuggestions(latest.name, { region });
    if (res.offline) {
      attemptedAutoLogo.delete(cardId);
      return false;
    }
    const chosen = res.best || (res.options.length === 1 && res.options[0].confident !== false ? res.options[0] : null);
    if (!chosen?.dataUrl) return false;
    const current = await db.getCard(cardId);
    if (!current || current.logo || current.customLogo || current.logoOptOut) return false;
    const upgradeGrey = !current.color || current.color === '#52525b';
    await db.putCard({
      ...current,
      customLogo: chosen.dataUrl,
      ...(upgradeGrey ? { color: '#ffffff', text: '#18181b' } : {}),
    });
    if (state.view.name === 'list' || (state.view.name === 'detail' && state.view.id === cardId)) render();
    return true;
  } catch {
    return false;
  }
}

async function prefetchStoreLocationsQuietly(cardId) {
  if (!cardId || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  try {
    const card = await db.getCard(cardId);
    if (!card || (Array.isArray(card.locations) && card.locations.length)) return;
    let pos = null;
    if (await hasGrantedGeoPermission()) {
      try { pos = await getCurrentPositionOnce(3000); } catch {}
    }
    const region = await effectiveRegion();
    const res = await fetchStoreLocations(card.name, { lat: pos?.lat, lng: pos?.lng, region });
    if (!res.locations.length) return;
    const fresh = await db.getCard(cardId);
    if (!fresh) return;
    const merged = mergeStoreLocations(fresh.locations, res.locations);
    await db.putCard({ ...fresh, locations: merged });
    cachedNearby = null;
    nearbyChecked = false;
  } catch {}
}

async function toggleFavorite(card) {
  if (!card.favorite) {
    const all = await db.listCards();
    const minSort = all.reduce((m, x) => (Number.isFinite(x.sort) ? Math.min(m, x.sort) : m), 0);
    await db.putCard({ ...card, favorite: true, starredAt: Date.now(), sort: minSort - 1 });
    return true;
  }
  const next = { ...card, favorite: false };
  delete next.starredAt;
  await db.putCard(next);
  return false;
}

function formatBalanceText(bal) {
  if (!bal || !Number.isFinite(bal.amount)) return '';
  return `${bal.currency || '£'}${bal.amount.toFixed(2)}`;
}

/* ---------------- Bottom nav ---------------- */
function renderNav() {
  const nav = el('nav', { class: 'bottom-nav' }, [
    navBtn('CARDS', '🎟️', 'cards', () => navigate({ name: 'list' })),
    navBtn('ADD', '➕', 'add', () => navigate({ name: 'add' })),
    navBtn('SETTINGS', '⚙️', 'settings', () => navigate({ name: 'settings' })),
  ]);
  app.append(nav);
}
function navBtn(label, ico, tab, onclick) {
  return el('button', { class: state.tab === tab && viewIsTabLevel() ? 'active' : '', onclick }, [
    el('span', { class: 'nav-ico' }, [ico]), label,
  ]);
}
function viewIsTabLevel() {
  return ['list', 'add', 'settings'].includes(state.view.name);
}

/* ---------------- Cards list ---------------- */
const SORTS = [
  { id: 'recent', label: 'Recent' },
  { id: 'az', label: 'A–Z' },
  { id: 'custom', label: 'Custom' },
];
let currentSort = localStorage.getItem('bp-sort') || 'recent';

async function renderCardsList() {
  const all = await db.listCards();

  /* Multi-select mode: bulk delete for duplicate floods (100+ cards OK). */
  const exitSelect = () => { selectMode = false; selectedIds = new Set(); render(); };
  const header = selectMode
    ? el('div', { class: 'topbar list-header select-header', 'data-testid': 'select-bar' }, [
        el('button', { class: 'icon-btn', 'aria-label': 'Cancel selection', onclick: exitSelect }, ['✕']),
        el('h1', { class: 'centered-title select-title' }, ['Select cards']),
        el('button', { class: 'bulk-btn danger', 'data-bulk': 'delete', disabled: true, onclick: async () => {
          if (!selectedIds.size) return;
          if (!confirm(`Permanently delete ${selectedIds.size} card(s)? This cannot be undone.`)) return;
          for (const id of selectedIds) await db.deleteCard(id);
          toast(`Deleted ${selectedIds.size} card(s)`);
          exitSelect();
        } }, ['🗑 Delete (0)']),
      ])
    : el('div', { class: 'topbar list-header' }, [
        el('span', { class: 'icon-btn back', 'aria-hidden': 'true' }, ['←']),
        el('h1', { class: 'centered-title' }, ['Loyalty Cards']),
        el('button', { class: 'icon-btn select-btn', 'aria-label': 'Select cards', title: 'Select cards', onclick: () => { selectMode = true; selectedIds = new Set(); render(); } }, ['☑']),
        el('button', { class: 'icon-btn', 'aria-label': 'Add card', onclick: () => navigate({ name: 'add' }) }, ['+']),
      ]);

  const nearbySlot = el('div', { class: 'nearby-slot' });
  const hasPinnedLocations = all.some((c) => Array.isArray(c.locations) && c.locations.length > 0);
  if (!selectMode && hasPinnedLocations && localStorage.getItem('bp-nearby') !== 'off') {
    const showNearby = (hit) => {
      nearbySlot.innerHTML = '';
      if (!hit) return;
      nearbySlot.append(el('button', {
        class: 'nearby-pill', 'data-testid': 'nearby-pill',
        onclick: () => navigate({ name: 'detail', id: hit.card.id }),
      }, [`📍 Nearby: ${hit.card.name}${hit.label ? ` (${hit.label})` : ''} — Tap to open`]));
    };
    if (cachedNearby) showNearby(cachedNearby);
    if (!nearbyChecked) {
      nearbyChecked = true;
      getCurrentPositionOnce().then((pos) => {
        const hits = findNearbyCards(all, pos, 250);
        cachedNearby = hits[0] || null;
        showNearby(cachedNearby);
      }).catch(() => {});
    }
  }

  const search = el('input', {
    class: 'search-bar', type: 'search', placeholder: 'Search cards', 'aria-label': 'Search cards',
    value: searchQuery,
    oninput: (e) => { searchQuery = e.target.value; updateGrid(); },
  });

  // Recents chips: favorited (bumped to front) + recently used cards. Hidden when empty.
  const recentCards = all
    .filter((c) => c.lastUsedAt || c.favorite)
    .sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0)
      || (b.starredAt || 0) - (a.starredAt || 0)
      || (b.lastUsedAt || 0) - (a.lastUsedAt || 0)
      || (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 10);
  const chipsWrap = el('div', { class: 'chips-row', 'data-testid': 'recents-row' });
  for (const c of recentCards) {
    chipsWrap.append(el('button', {
      class: `brand-chip${isLightHex(c.color) ? ' light-tile' : ''}`,
      style: `background:${c.color || '#52525b'};color:${c.text || '#fff'}`,
      'aria-label': c.name, title: c.name,
      onclick: () => navigate({ name: 'detail', id: c.id }),
    }, [tileVisual(c, 'chip-letter', 'chip-logo')]));
  }

  // Category filter pills: only shown when wallet has >= 6 cards spanning >= 2 categories (zero clutter for small wallets).
  const presentCats = new Set(all.map(effectiveCategory).filter(Boolean));
  const catRow = el('div', { class: 'category-pills', 'data-testid': 'category-pills' });
  const showCatPills = !selectMode && all.length >= 6 && presentCats.size >= 2;
  if (showCatPills) {
    if (activeCategory !== 'all' && !presentCats.has(activeCategory)) activeCategory = 'all';
    const mkCatPill = (id, label) => el('button', {
      class: `cat-pill${activeCategory === id ? ' active' : ''}`,
      onclick: () => {
        activeCategory = id;
        catRow.querySelectorAll('.cat-pill').forEach((b) => b.classList.toggle('active', b.dataset.cat === id));
        updateGrid();
      },
      'data-cat': id,
    }, [label]);
    catRow.append(mkCatPill('all', 'All'));
    for (const cat of CATEGORIES) {
      if (presentCats.has(cat.id)) catRow.append(mkCatPill(cat.id, `${cat.icon} ${cat.label}`));
    }
  } else {
    activeCategory = 'all';
  }

  const sortLabelText = () => `Sort: ${(SORTS.find((s) => s.id === currentSort) || SORTS[0]).label}`;
  const sortBtn = el('button', { class: 'sort-link', 'data-testid': 'sort-link', onclick: cycleSort }, [sortLabelText()]);
  const sectionHead = el('div', { class: 'section-head' }, [
    el('span', { class: 'count-label', 'data-testid': 'cards-count' }, ['']),
    sortBtn,
  ]);

  const grid = el('div', { class: 'cards-grid', 'data-testid': 'cards-grid' });
  const frag = el('div');
  frag.append(header, nearbySlot, search, chipsWrap, ...(showCatPills ? [catRow] : []), sectionHead, grid);

  const countLabel = sectionHead.querySelector('.count-label');
  const updateGrid = () => {
    const q = searchQuery.trim().toLowerCase();
    let visible = q
      ? all.filter((c) =>
          c.name.toLowerCase().includes(q)
          || String(c.number || '').toLowerCase().includes(q))
      : all;
    if (activeCategory !== 'all') {
      visible = visible.filter((c) => effectiveCategory(c) === activeCategory);
    }
    countLabel.textContent = selectMode ? `${selectedIds.size} selected` : `${visible.length} loyalty card${visible.length === 1 ? '' : 's'}`;
    grid.innerHTML = '';
    for (const c of sortCards(visible, currentSort)) grid.append(listTile(c));
    if (!visible.length) {
      grid.append(el('div', { class: 'empty-state', style: 'grid-column:1/-1' }, [
        el('div', { class: 'caption', style: 'padding:24px 0' }, ['No cards match your search']),
      ]));
    }
    if (!selectMode) grid.append(el('button', {
      class: 'card-tile add-tile', 'aria-label': 'Add card',
      onclick: () => navigate({ name: 'add' }),
    }, [el('span', { class: 'add-plus' }, ['+'])]));
  };
  updateGrid();

  if (selectMode) {
    search.remove(); chipsWrap.remove();
  }

  function cycleSort() {
    const idx = SORTS.findIndex((s) => s.id === currentSort);
    currentSort = SORTS[(idx + 1) % SORTS.length].id;
    localStorage.setItem('bp-sort', currentSort);
    sortBtn.textContent = sortLabelText();
    toast(`Sorted: ${SORTS.find((s) => s.id === currentSort).label}`);
    updateGrid();
  }

  if (!all.length) {
    nearbySlot.remove(); search.remove(); chipsWrap.remove(); sectionHead.remove();
    frag.append(el('div', { class: 'empty-state' }, [
      el('div', { class: 'big-ico' }, ['🎟️']),
      el('div', { style: 'font-weight:700;font-size:18px' }, ['Welcome to Bonus Point']),
      el('div', { class: 'caption', style: 'padding:8px 12px' },
        ['Add your loyalty cards once — they live on this device and work offline.']),
      el('button', { class: 'btn-red', onclick: () => navigate({ name: 'add' }) }, ['Add your first card']),
    ]));
    app.append(frag);
    return;
  }
  if (!selectMode) enableDragReorder(grid, sortCards(all, 'custom'));
  app.append(frag);
  if (state.view.focusSearch) {
    state.view.focusSearch = false;
    search.focus();
  }
}

/* Multi-select state lives outside render — the select bar reads it live. */
let selectMode = false;
let selectedIds = new Set();
function refreshActionBar() {
  const n = selectedIds.size;
  const del = document.querySelector('[data-bulk=delete]');
  if (del) { del.textContent = `🗑 Delete (${n})`; del.disabled = !n; }
}

function listTile(c) {
  const exp = expiryStatus(c.expiresAt);
  const showExpBadge = exp.state === 'soon' || exp.state === 'expired';
  const balText = isVoucherCard(c) ? formatBalanceText(c.balance) : '';

  const tile = el('button', {
    class: `card-tile${isLightHex(c.color) ? ' light-tile' : ''}${selectMode ? ' selecting' : ''}${selectedIds.has(c.id) ? ' selected' : ''}`,
    style: `background:${c.color || '#52525b'}`, 'data-card-id': c.id,
    role: 'button', 'aria-label': c.name,
    onclick: () => {
      if (suppressClick) return;
      if (selectMode) {
        if (selectedIds.has(c.id)) { selectedIds.delete(c.id); tile.classList.remove('selected'); }
        else { selectedIds.add(c.id); tile.classList.add('selected'); }
        const label = document.querySelector('.count-label');
        if (label) label.textContent = `${selectedIds.size} selected`;
        refreshActionBar();
        return;
      }
      navigate({ name: 'detail', id: c.id });
    },
  }, [
    selectMode ? el('span', { class: 'select-check', 'aria-hidden': 'true' }, [selectedIds.has(c.id) ? '✓' : '']) : null,
    tileVisual(c),
    balText ? el('span', { class: 'tile-balance' }, [balText]) : null,
    showExpBadge ? el('span', { class: `tile-expiry ${exp.state}` }, [exp.state === 'expired' ? 'Expired' : `${exp.days}d`]) : null,
    el('span', {
      class: `tile-star${c.favorite ? ' on' : ''}`, style: `color:${c.text || '#fff'}`, 'aria-label': c.favorite ? 'Remove favorite' : 'Add favorite',
      onclick: async (e) => {
        e.stopPropagation();
        if (selectMode) return;
        await toggleFavorite(c);
        render();
      },
    }, [c.favorite ? '★' : '☆']),
  ]);
  return tile;
}

/* Long-press drag-and-drop reordering across the cards grid. */
let suppressClick = false;
function enableDragReorder(root, orderedCards) {
  let dragged = null;
  let pressTimer = null;
  let startX = 0, startY = 0;

  const tiles = () => Array.from(root.querySelectorAll('.card-tile'));

  root.addEventListener('pointerdown', (e) => {
    const tile = e.target.closest?.('.card-tile');
    if (!tile || e.button) return;
    startX = e.clientX; startY = e.clientY;
    pressTimer = setTimeout(() => {
      dragged = tile;
      tile.classList.add('dragging');
      if (navigator.vibrate) navigator.vibrate(30);
      suppressClick = true;
      try { tile.setPointerCapture(e.pointerId); } catch {}
    }, 350);
  });

  root.addEventListener('pointermove', (e) => {
    if (!dragged) {
      if (pressTimer && Math.hypot(e.clientX - startX, e.clientY - startY) > 12) {
        clearTimeout(pressTimer); pressTimer = null;
      }
      return;
    }
    e.preventDefault();
    dragged.style.transform = `translate(${e.clientX - startX}px, ${e.clientY - startY}px)`;
    for (const t of tiles()) {
      if (t === dragged) continue;
      const tr = t.getBoundingClientRect();
      const hit = e.clientX >= tr.left && e.clientX <= tr.right && e.clientY >= tr.top && e.clientY <= tr.bottom;
      t.classList.toggle('drop-target', hit);
    }
  }, { passive: false });

  const finish = async () => {
    clearTimeout(pressTimer); pressTimer = null;
    if (!dragged) return;
    const tile = dragged;
    dragged = null;
    tile.classList.remove('dragging');
    tile.style.transform = '';
    const target = tiles().find((t) => t.classList.contains('drop-target'));
    tiles().forEach((t) => t.classList.remove('drop-target'));
    setTimeout(() => { suppressClick = false; }, 0);
    if (!target) return;
    const draggedId = tile.dataset.cardId;
    const targetId = target.dataset.cardId;
    if (!draggedId || !targetId || draggedId === targetId) return;
    const ids = orderedCards.map((c) => c.id);
    const fromIdx = ids.indexOf(draggedId);
    const wasBefore = fromIdx < ids.indexOf(targetId);
    ids.splice(fromIdx, 1);
    const tIdx = ids.indexOf(targetId);
    ids.splice(wasBefore ? tIdx + 1 : tIdx, 0, draggedId);
    const byId = new Map(orderedCards.map((c) => [c.id, c]));
    for (let i = 0; i < ids.length; i++) {
      const card = byId.get(ids[i]);
      if (card && (card.sort ?? 0) !== i) await db.putCard({ ...card, sort: i });
    }
    render();
  };
  root.addEventListener('pointerup', finish);
  root.addEventListener('pointercancel', finish);
}

/* ---------------- Card detail (dark premium view) ---------------- */
function manageRow({ icon, label, sub, danger, testId, onclick }) {
  return el('button', {
    class: `manage-row${danger ? ' danger' : ''}`,
    ...(testId ? { 'data-testid': testId } : {}),
    onclick,
  }, [
    el('span', { class: 'manage-ico', 'aria-hidden': 'true' }, [icon]),
    el('span', { class: 'manage-label' }, [
      el('span', { class: 'manage-title' }, [label]),
      sub ? el('span', { class: 'manage-sub' }, [sub]) : null,
    ]),
    el('span', { class: 'chev', 'aria-hidden': 'true' }, ['›']),
  ]);
}

function openBrightOverlay(card, code, value) {
  document.querySelector('.bright-overlay')?.remove();
  const square = isSquare2D(code);
  const bigCanvas = el('canvas', { class: square ? 'qr' : 'barcode' });
  const close = () => {
    overlay.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('keydown', onKey);

  const overlay = el('div', {
    class: 'bright-overlay', 'data-testid': 'bright-overlay', role: 'dialog', 'aria-label': `${card.name} full-screen code`,
    onclick: (e) => { if (e.target === overlay) close(); },
  }, [
    el('div', { class: 'bright-top' }, [
      el('span', { class: 'bright-title' }, [card.name]),
      el('button', { class: 'bright-close', 'data-testid': 'bright-close', 'aria-label': 'Close bright view', onclick: close }, ['✕ Close']),
    ]),
    el('div', { class: 'bright-card' }, [bigCanvas]),
  ]);
  document.body.append(overlay);
  renderCode(bigCanvas, code, value, { scale: square ? 8 : 6 });
}

async function renderDetail(id) {
  const card = await db.getCard(id);
  if (!card) return navigate({ name: 'list' }, { replace: true });

  // Screen Wake Lock keeps the display awake at checkout until user navigates away.
  let wakeSentinel = null;
  const acquireWakeLock = async () => {
    try {
      if (document.visibilityState === 'visible' && navigator.wakeLock?.request) {
        wakeSentinel = await navigator.wakeLock.request('screen');
      }
    } catch {}
  };
  acquireWakeLock();
  const onVis = () => { if (document.visibilityState === 'visible') acquireWakeLock(); };
  document.addEventListener('visibilitychange', onVis);
  activeCleanup = () => {
    document.removeEventListener('visibilitychange', onVis);
    try { wakeSentinel?.release?.(); } catch {}
    wakeSentinel = null;
  };

  if (!card.lastUsedAt || Date.now() - card.lastUsedAt > 60_000) {
    card.lastUsedAt = Date.now();
    await db.putCard(card);
  }

  const faceColor = card.color || '#52525b';
  if (!card.logo && !card.customLogo && !card.logoOptOut) {
    const presetMatch = findCatalogLogoMatch(card.name);
    if (presetMatch && hasLogo(presetMatch.id)) {
      card.logo = presetMatch.id;
      if (faceColor === '#52525b') {
        card.color = presetMatch.color || '#52525b';
        card.ink = presetMatch.ink || '#ffffff';
        card.text = presetMatch.text || autoTextColor(card.color);
      }
      db.putCard(card);
    }
  }
  const activeFaceColor = card.color || '#52525b';
  const preset = card.logo ? CATALOG.find((c) => c.id === card.logo) : null;
  const activeCode = resolveCode(card, preset);
  const activeValue = (activeCode !== 'barcode' && !['CODE128', 'EAN13', 'EAN8', 'UPC', 'UPCE', 'CODE39', 'CODE93', 'ITF', 'ITF14', 'CODABAR'].includes(activeCode) && card.payload)
    ? card.payload : (card.number || '');

  const favBtn = el('button', {
    class: `icon-btn detail-fav-btn${card.favorite ? ' on' : ''}`,
    'data-testid': 'detail-fav-btn',
    'aria-label': card.favorite ? 'Remove favorite' : 'Add favorite',
    onclick: async () => {
      const nextFav = await toggleFavorite(card);
      toast(nextFav ? 'Pinned to top' : 'Removed from favorites');
      render();
    },
  }, [card.favorite ? '★' : '☆']);

  const header = el('div', { class: 'topbar detail-topbar' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: () => navigate({ name: 'list' }) }, ['←']),
    el('h1', {}, [card.name]),
    favBtn,
  ]);

  const canvas = el('canvas', { id: 'barcode-canvas' });
  const codeWrap = el('button', {
    class: 'code-canvas-btn', 'aria-label': 'Enlarge code for scanning',
    onclick: () => openBrightOverlay(card, activeCode, activeValue),
  }, [canvas]);

  let pinRevealed = false;
  const pinRow = card.pin ? el('button', {
    class: 'pin-row', 'data-testid': 'pin-row',
    onclick: async () => {
      pinRevealed = !pinRevealed;
      pinRow.textContent = pinRevealed ? `PIN: ${card.pin} (tap to copy)` : `PIN: ${'•'.repeat(Math.min(8, card.pin.length))} (tap to reveal)`;
      if (pinRevealed) {
        try { await navigator.clipboard?.writeText(card.pin); toast('PIN copied'); } catch {}
      }
    },
  }, [`PIN: ${'•'.repeat(Math.min(8, card.pin.length))} (tap to reveal)`]) : null;

  const exp = expiryStatus(card.expiresAt);
  const expRow = exp.state !== 'none'
    ? el('div', { class: `expiry-row ${exp.state}`, 'data-testid': 'expiry-row' }, [
        exp.state === 'expired' ? `⚠️ Expired (${card.expiresAt})` : `⏳ ${exp.label}`,
      ])
    : null;

  const logoBtn = el('button', {
    type: 'button',
    class: 'face-logo face-logo-btn',
    style: `background:${activeFaceColor}`,
    'aria-label': 'Change shop logo',
    title: 'Change shop logo',
    onclick: () => navigate({ name: 'edit', id: card.id, autoSearchLogo: true }),
  }, [tileVisual(card, 'face-logo-letter', 'face-logo-img')]);

  const face = el('div', { class: 'card-face detail-face' }, [
    el('div', { class: `face-strip${isLightHex(activeFaceColor) ? ' light-tile' : ''}`, style: `background:${activeFaceColor}` }, [
      logoBtn,
      el('span', { class: 'face-title', style: `color:${card.text || '#fff'}` }, [card.name]),
    ]),
    el('div', { class: 'face-body' }, [
      codeWrap,
      el('div', { class: 'tap-hint' }, ['Tap code to enlarge']),
      pinRow,
      expRow,
    ]),
  ]);

  // Horizontal swipe across card face jumps to next / previous card in wallet.
  const allSorted = sortCards(await db.listCards(), currentSort);
  if (allSorted.length > 1) {
    let swipeX = 0, swipeY = 0;
    face.addEventListener('pointerdown', (e) => { swipeX = e.clientX; swipeY = e.clientY; });
    face.addEventListener('pointerup', (e) => {
      const dx = e.clientX - swipeX, dy = e.clientY - swipeY;
      if (Math.abs(dx) > 65 && Math.abs(dy) < 45) {
        const idx = allSorted.findIndex((c) => c.id === card.id);
        if (idx >= 0) {
          const nextIdx = dx < 0 ? (idx + 1) % allSorted.length : (idx - 1 + allSorted.length) % allSorted.length;
          navigate({ name: 'detail', id: allSorted[nextIdx].id }, { replace: true });
        }
      }
    });
  }

  const renderCardCode = async () => {
    const code = resolveCode(card, preset);
    const square = isSquare2D(code);
    const rect2d = code === 'pdf417';
    canvas.classList.toggle('qr', square);
    canvas.classList.toggle('barcode', !square);
    canvas.classList.toggle('pdf417', rect2d);
    resetCanvas(canvas);
    const ok = await renderCode(canvas, code, activeValue, { scale: 4 });
    codeWrap.style.display = ok ? '' : 'none';
    face.querySelector('.code-error')?.remove();
    if (!ok) {
      const v = validateCode(code, activeValue);
      const errBox = el('div', { class: 'code-error' }, [
        el('div', {}, [v.reason || 'Code could not be rendered for this format.']),
        code !== 'CODE128' ? el('button', {
          class: 'btn-secondary fallback-c128',
          onclick: async () => {
            await db.putCard({ ...card, format: 'CODE128', displayFormat: 'barcode' });
            render();
          },
        }, ['Render as Code 128']) : null,
      ]);
      codeWrap.after(errBox);
    }
  };
  renderCardCode();

  const container = el('div', { class: 'detail-view' }, [header]);
  const wasJustAdded = Boolean(state.view.justAdded);
  if (wasJustAdded) {
    state.view.justAdded = false;
    container.append(el('div', { class: 'success-banner' }, ['✓ Successfully added your card!']));
  }
  container.append(face);

  // Voucher-only credit balance bar (hidden for standard loyalty cards).
  if (isVoucherCard(card) && card.balance && Number.isFinite(card.balance.amount)) {
    const adjustBalance = async (sign) => {
      const raw = prompt(sign < 0 ? 'Amount spent:' : 'Amount to add:');
      if (!raw) return;
      const delta = parseFloat(raw.replace(/[^0-9.]/g, ''));
      if (!Number.isFinite(delta) || delta <= 0) { toast('Enter a valid amount'); return; }
      const nextAmt = Math.max(0, Math.round((card.balance.amount + sign * delta) * 100) / 100);
      await db.putCard({ ...card, balance: { ...card.balance, amount: nextAmt, updatedAt: Date.now() } });
      toast(`Balance: ${formatBalanceText({ ...card.balance, amount: nextAmt })}`);
      render();
    };
    container.append(el('div', { class: 'balance-bar', 'data-testid': 'balance-bar' }, [
      el('div', { class: 'balance-info' }, [
        el('span', { class: 'balance-label' }, ['Balance']),
        el('strong', { class: 'balance-amount', 'data-testid': 'balance-amount' }, [formatBalanceText(card.balance)]),
      ]),
      el('div', { class: 'balance-actions' }, [
        el('button', { 'data-testid': 'balance-spend', onclick: () => adjustBalance(-1) }, ['− Spend']),
        el('button', { 'data-testid': 'balance-add', onclick: () => adjustBalance(1) }, ['+ Top up']),
      ]),
    ]));
  }

  const locs = Array.isArray(card.locations) ? card.locations : [];
  const manage = el('div', { class: 'manage-section' }, [
    el('div', { class: 'manage-head' }, ['Manage']),
    manageRow({ icon: '✏️', label: 'Edit card', sub: 'Name, number, format & logo', testId: 'edit-card-row', onclick: () => editCard(card) }),
    manageRow({
      icon: '📍', label: 'Store locations', sub: locs.length ? `${locs.length} nearby store${locs.length === 1 ? '' : 's'} saved` : 'Find nearby stores automatically',
      testId: 'location-row', onclick: () => navigate({ name: 'locations', id: card.id }),
    }),
    manageRow({
      icon: '🗑️', label: 'Delete card', danger: true, testId: 'delete-card-row',
      onclick: async () => {
        if (!confirm(`Permanently delete "${card.name}"?`)) return;
        await db.deleteCard(card.id);
        toast('Card deleted');
        goList();
      },
    }),
  ]);
  container.append(manage);

  const others = allSorted.filter((c) => c.id !== card.id).slice(0, 6);
  if (others.length) {
    const strip = el('div', { class: 'next-strip' });
    for (const c of others) {
      strip.append(el('button', {
        class: `row-card small-tile${isLightHex(c.color) ? ' light-tile' : ''}`,
        style: `background:${c.color || '#52525b'}`, 'aria-label': c.name, title: c.name,
        onclick: () => navigate({ name: 'detail', id: c.id }),
      }, [tileVisual(c, 'small-letter', 'tile-logo')]));
    }
    container.append(el('div', { class: 'manage-head' }, ['Next card']), strip);
  }

  app.append(container);

  // Magic background logo enrichment if card has no logo yet (never blocks offline use).
  if (!card.logo && !card.customLogo && !card.logoOptOut) {
    autoEnrichCardLogo(card.id);
  }

  if (!wasJustAdded && localStorage.getItem('bp-autobright') === '1') {
    openBrightOverlay(card, activeCode, activeValue);
  }
}

function editCard(card, opts = {}) { navigate({ name: 'edit', id: card.id, ...opts }); }

function goList() { navigate({ name: 'list' }, { replace: true }); }

/* Bundled brand logo (imported at build time from src/assets/logos — never fetched at runtime). */
function logoImg(id, ink = '#ffffff', cls = 'tile-logo') {
  const src = logoSrc(id, ink);
  if (!src) return null;
  return el('img', { class: cls, src, alt: '', draggable: 'false' });
}

/* ---------------- Add card & Batch importer ---------------- */
async function handleBatchImportFiles(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  const items = [];
  toast(`Reading ${files.length} file${files.length === 1 ? '' : 's'}…`);
  for (const file of files) {
    if (file.name.toLowerCase().endsWith('.pkpass') || file.type === 'application/vnd.apple.pkpass') {
      try {
        const card = parsePkPassBytes(await file.arrayBuffer());
        items.push(card);
      } catch (e) { console.warn('pkpass fail', file.name, e); }
    } else if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
      try {
        const hit = await decodeImageFile(file);
        const mapped = mapScanFormat(hit.format);
        const num = normalizeScannedValue(mapped.format, hit.text);
        const matched = matchCardPrefix(num, hit.text);
        const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 40) || 'Imported card';
        const idn = identityOf(matched);
        items.push({
          name: matched?.name || baseName,
          number: num,
          format: matched?.code === 'aztec' ? 'AZTEC' : matched?.code === 'qr' ? 'QR' : mapped.format,
          displayFormat: mapped.displayFormat,
          color: idn.color,
          ink: idn.ink,
          text: idn.text,
          logo: matched?.id || null,
          category: matched?.category || '',
        });
      } catch (e) { console.warn('image decode fail', file.name, e); }
    }
  }
  if (!items.length) {
    toast('No barcodes or .pkpass passes found');
    return;
  }
  navigate({ name: 'batch-import', items });
}

function renderBatchImport({ items = [] }) {
  const list = [...items];
  const header = el('div', { class: 'topbar' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: () => navigate({ name: 'add' }) }, ['←']),
    el('h1', {}, [`Review import (${list.length})`]),
  ]);

  const listWrap = el('div', { class: 'batch-list' });
  const saveBtn = el('button', {
    class: 'btn-primary', 'data-testid': 'batch-save-all',
    onclick: async () => {
      if (!list.length) return;
      const existing = await db.listCards();
      let sort = existing.length;
      let saved = 0;
      const savedIds = [];
      for (const item of list) {
        const name = item.name.trim() || 'Imported card';
        const dupe = await db.findActiveDuplicate({ name, number: item.number, logo: item.logo || null });
        if (dupe) continue;
        const id = uid();
        await db.putCard(normalizeCard({ ...item, id, name, sort: sort++, createdAt: Date.now() }));
        savedIds.push(id);
        saved++;
      }
      requestPersistQuietly();
      for (const id of savedIds) autoEnrichCardLogo(id);
      toast(`Saved ${saved} card${saved === 1 ? '' : 's'}`);
      goList();
    },
  }, [`Save all (${list.length})`]);

  const draw = () => {
    listWrap.innerHTML = '';
    saveBtn.textContent = `Save all (${list.length})`;
    saveBtn.disabled = !list.length;
    if (!list.length) {
      listWrap.append(el('div', { class: 'caption' }, ['No items remaining to import']));
      return;
    }
    list.forEach((item, idx) => {
      const nameIn = el('input', {
        type: 'text', value: item.name, 'aria-label': 'Card name',
        oninput: (e) => { item.name = e.target.value; },
      });
      listWrap.append(el('div', { class: 'row-card batch-row' }, [
        el('span', { class: 'arch-dot', style: `background:${item.color || '#52525b'}` }),
        el('div', { class: 'row-value' }, [
          nameIn,
          el('div', { class: 'batch-meta' }, [`${formatLabel(item.format)} · ${item.number}`]),
        ]),
        el('button', {
          class: 'icon-btn', 'aria-label': 'Remove item',
          onclick: () => { list.splice(idx, 1); draw(); },
        }, ['✕']),
      ]));
    });
  };
  draw();

  app.append(header, listWrap, el('div', { class: 'form' }, [saveBtn]));
}

async function renderAdd() {
  const region = await effectiveRegion();
  const header = el('div', { class: 'topbar' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: goList }, ['←']),
    el('h1', {}, ['Add card']),
  ]);

  const search = el('input', {
    class: 'search-bar catalog-search', type: 'search',
    placeholder: 'Search brands (e.g. Tesco, Costco, Lidl)…', 'aria-label': 'Search brands',
    'data-testid': 'catalog-search',
    value: catalogQuery,
    oninput: (e) => { catalogQuery = e.target.value; fill(); },
  });

  const quickScanBtn = el('button', {
    class: 'btn-primary quick-scan-btn', 'data-testid': 'quick-scan-btn',
    onclick: () => navigate({ name: 'number', catalogId: null }),
  }, ['📷 Quick scan any card']);

  const batchBtn = el('button', {
    class: 'btn-secondary batch-import-btn', 'data-testid': 'batch-import-btn',
    onclick: () => {
      const input = el('input', { type: 'file', accept: 'image/*,.pkpass,application/vnd.apple.pkpass', multiple: true });
      input.onchange = () => handleBatchImportFiles(input.files);
      input.click();
    },
  }, ['📂 Import .pkpass / Screenshots']);

  const label = el('div', { class: 'section-label', 'data-testid': 'popular-label' }, [
    `Popular cards — ${REGION_LABELS[region] || region}`,
  ]);

  const grid = el('div', { class: 'popular-grid' });
  const toggle = el('button', {
    class: 'show-all-toggle', 'data-testid': 'show-all-toggle',
    onclick: () => { showAllRegions = !showAllRegions; toggle.textContent = showAllRegions ? 'Show my region only' : 'Show all regions'; fill(); },
  }, [showAllRegions ? 'Show my region only' : 'Show all regions']);

  const fill = () => {
    grid.innerHTML = '';
    const q = catalogQuery.trim().toLowerCase();
    const list = q
      ? CATALOG.filter((item) => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))
      : CATALOG.filter((item) => showAllRegions || regionMatches(item.regions, region));

    label.textContent = q
      ? `Search results (${list.length})`
      : `Popular cards — ${REGION_LABELS[region] || region}`;
    toggle.style.display = q ? 'none' : '';

    for (const item of list) {
      grid.append(el('button', {
        class: `card-tile${isLightHex(item.color) ? ' light-tile' : ''}`,
        style: `background:${item.color}`, 'aria-label': item.name,
        onclick: () => navigate({ name: 'number', catalogId: item.id }),
      }, [
        logoImg(item.id, item.ink),
      ]));
    }
    const customLabel = q ? `＋ Add "${catalogQuery.trim()}"` : '＋ Custom card';
    grid.append(el('button', {
      class: 'card-tile', style: 'background:#52525b',
      onclick: () => navigate({ name: 'number', catalogId: null, initialName: q ? catalogQuery.trim() : '' }),
    }, [el('div', { class: 'tile-name', style: 'text-align:center;font-size:12px' }, [customLabel])]));
  };
  fill();

  app.append(header, search, el('div', { class: 'quick-scan-wrap' }, [quickScanBtn, batchBtn]), label, grid, toggle,
    el('div', { class: 'caption' }, ['Select a brand, scan a barcode, or import .pkpass / screenshots']));
}

function createLogoPicker({
  getQuery, initialLogo = '', hasBuiltinLogo = false,
  onChange, onRemove, autoSearch = false, autoSelect = false,
}) {
  let selectedLogo = initialLogo || '';
  let debounceTimer = null;
  let abortCtrl = null;
  let destroyed = false;
  let userEditedSearch = false;
  let userTouched = Boolean(initialLogo);
  let isAutoSelected = false;
  let matchedBuiltin = null;

  const currentWrap = el('div', { class: 'logo-picker-current' });
  const statusEl = el('div', { class: 'logo-picker-status', 'data-testid': 'logo-status' }, [
    'Search online or upload any image (PNG, JPG, WebP, SVG, ICO)',
  ]);
  const optionsGrid = el('div', { class: 'logo-options-grid', 'data-testid': 'logo-options' });

  const searchInput = el('input', {
    type: 'search',
    class: 'logo-search-input',
    'data-testid': 'logo-search-input',
    placeholder: 'Search shop name or website…',
    value: String(getQuery?.() || '').trim(),
    'aria-label': 'Logo search query',
    oninput: () => { userEditedSearch = true; },
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSearch();
      }
    },
  });

  const removeBtn = el('button', {
    type: 'button',
    class: 'logo-action-btn logo-remove-btn',
    'data-testid': 'logo-remove-btn',
    onclick: () => {
      userTouched = true;
      isAutoSelected = false;
      matchedBuiltin = null;
      selectedLogo = '';
      renderCurrent();
      optionsGrid.querySelectorAll('.logo-opt-btn').forEach((b) => b.classList.remove('selected'));
      onChange?.('', { manual: true });
      onRemove?.();
    },
  }, [hasBuiltinLogo ? '↺ Reset to default' : '✕ Remove']);

  const renderCurrent = () => {
    currentWrap.innerHTML = '';
    removeBtn.style.display = selectedLogo ? '' : 'none';
    if (matchedBuiltin && !selectedLogo) {
      const src = logoSrc(matchedBuiltin.id, matchedBuiltin.ink);
      if (src) {
        currentWrap.style.display = '';
        currentWrap.append(
          el('img', {
            class: 'logo-opt-img',
            src,
            alt: matchedBuiltin.name,
            style: `background:${matchedBuiltin.color || '#52525b'}`,
          }),
          el('span', { class: 'logo-current-label' }, [`Built-in ${matchedBuiltin.name} logo`]),
        );
        return;
      }
    }
    if (!selectedLogo) {
      currentWrap.style.display = 'none';
      return;
    }
    currentWrap.style.display = '';
    currentWrap.append(
      el('img', { class: 'logo-opt-img', src: selectedLogo, alt: 'Selected shop logo' }),
      el('span', { class: 'logo-current-label' }, ['Selected shop logo']),
    );
  };
  renderCurrent();

  const clearAutoSelection = () => {
    if (isAutoSelected && !userTouched && selectedLogo) {
      selectedLogo = '';
      isAutoSelected = false;
      renderCurrent();
      onChange?.('', { auto: true });
    }
  };

  const searchBtn = el('button', {
    type: 'button',
    class: 'logo-action-btn',
    'data-testid': 'logo-search-btn',
    onclick: () => runSearch(),
  }, ['🔍 Search']);

  const fileInput = el('input', {
    type: 'file',
    accept: 'image/*,.png,.jpg,.jpeg,.webp,.gif,.ico,.bmp,.avif,.svg',
    'data-testid': 'logo-file-input',
    style: 'display:none',
    onchange: async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        userTouched = true;
        isAutoSelected = false;
        matchedBuiltin = null;
        selectedLogo = await shrinkLogoIcon(file);
        renderCurrent();
        optionsGrid.querySelectorAll('.logo-opt-btn').forEach((b) => b.classList.remove('selected'));
        onChange?.(selectedLogo, { manual: true });
        toast('Custom logo selected');
      } catch {
        toast('Could not load logo');
      }
    },
  });

  const uploadBtn = el('button', {
    type: 'button',
    class: 'logo-action-btn',
    'data-testid': 'logo-upload-btn',
    onclick: () => fileInput.click(),
  }, ['📁 Upload image']);

  const element = el('div', { class: 'logo-picker', 'data-testid': 'logo-picker' }, [
    el('div', { class: 'logo-search-bar' }, [searchInput, searchBtn]),
    el('div', { class: 'logo-actions' }, [uploadBtn, removeBtn, fileInput]),
    currentWrap,
    statusEl,
    optionsGrid,
  ]);

  async function runSearch() {
    if (destroyed) return;
    const q = (searchInput.value || String(getQuery?.() || '')).trim();
    if (q.length < 2) {
      matchedBuiltin = null;
      clearAutoSelection();
      renderCurrent();
      optionsGrid.innerHTML = '';
      statusEl.textContent = 'Enter at least 2 characters of the shop name to search logos';
      return;
    }

    if (!hasBuiltinLogo && !userTouched) {
      const catMatch = findCatalogLogoMatch(q);
      if (catMatch) {
        abortCtrl?.abort();
        matchedBuiltin = catMatch;
        clearAutoSelection();
        renderCurrent();
        optionsGrid.innerHTML = '';
        statusEl.textContent = 'Built-in brand logo matched (offline) — or search/upload a custom image';
        return;
      }
    }
    matchedBuiltin = null;

    abortCtrl?.abort();
    abortCtrl = new AbortController();
    statusEl.textContent = `Searching online for "${q}"…`;
    optionsGrid.innerHTML = '';

    let res;
    try {
      const region = await effectiveRegion();
      res = await fetchLogoSuggestions(q, { region, signal: abortCtrl.signal });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      res = { options: [], best: null, offline: true };
    }
    if (destroyed) return;

    const { options: hits, best, offline } = res;
    if (offline) {
      clearAutoSelection();
      renderCurrent();
      statusEl.textContent = 'Offline — connect to search logos online (or upload an image)';
      return;
    }
    if (!hits.length) {
      clearAutoSelection();
      renderCurrent();
      statusEl.textContent = 'No logos found — try a shorter name, domain (e.g. shop.co.uk), or upload an image';
      return;
    }

    let autoMatched = false;
    if (autoSelect && !userTouched && !hasBuiltinLogo) {
      if (best?.dataUrl) {
        selectedLogo = best.dataUrl;
        isAutoSelected = true;
        renderCurrent();
        onChange?.(selectedLogo, { auto: true });
        autoMatched = true;
      } else {
        clearAutoSelection();
      }
    }

    statusEl.textContent = autoMatched
      ? 'Logo found automatically — tap another to change:'
      : 'Select a logo below:';
    for (const opt of hits) {
      const btn = el('button', {
        type: 'button',
        class: `logo-opt-btn${selectedLogo === opt.dataUrl ? ' selected' : ''}`,
        'data-testid': 'logo-option',
        title: opt.sub ? `${opt.label} (${opt.sub})` : opt.label,
        onclick: () => {
          userTouched = true;
          isAutoSelected = false;
          matchedBuiltin = null;
          selectedLogo = selectedLogo === opt.dataUrl ? '' : opt.dataUrl;
          optionsGrid.querySelectorAll('.logo-opt-btn').forEach((b) => b.classList.remove('selected'));
          if (selectedLogo) btn.classList.add('selected');
          renderCurrent();
          onChange?.(selectedLogo, { manual: true });
          if (!selectedLogo) onRemove?.();
        },
      }, [
        el('img', { class: 'logo-opt-img', src: opt.dataUrl, alt: '' }),
        el('span', { class: 'logo-opt-label' }, [opt.label || q]),
      ]);
      optionsGrid.append(btn);
    }
  }

  function scheduleSearch() {
    clearTimeout(debounceTimer);
    if (!userEditedSearch) {
      searchInput.value = String(getQuery?.() || '').trim();
    }
    const q = (searchInput.value || '').trim();
    if (q.length < 2) {
      matchedBuiltin = null;
      clearAutoSelection();
      renderCurrent();
      optionsGrid.innerHTML = '';
      statusEl.textContent = 'Search online or upload any image (PNG, JPG, WebP, SVG, ICO)';
      return;
    }
    if (!hasBuiltinLogo && !userTouched) {
      const catMatch = findCatalogLogoMatch(q);
      if (catMatch) {
        abortCtrl?.abort();
        matchedBuiltin = catMatch;
        clearAutoSelection();
        renderCurrent();
        optionsGrid.innerHTML = '';
        statusEl.textContent = 'Built-in brand logo matched (offline) — or search/upload a custom image';
        return;
      }
    }
    debounceTimer = setTimeout(() => {
      if (!destroyed) runSearch();
    }, 350);
  }

  function destroy() {
    destroyed = true;
    clearTimeout(debounceTimer);
    abortCtrl?.abort();
  }

  if (autoSearch && searchInput.value.trim().length >= 2) {
    runSearch();
  }

  return { element, scheduleSearch, runSearch, destroy };
}

/* ---------------- Card number / scan ---------------- */
function renderNumber({ catalogId, initialName = '' }) {
  const preset = catalogId ? CATALOG.find((c) => c.id === catalogId) : null;
  let { color, ink, text } = identityOf(preset);
  let customLogo = '';
  let format = preset?.format || 'CODE128';
  if (preset?.code === 'aztec') format = 'AZTEC';
  else if (preset?.code === 'qr') format = 'QR';
  else if (preset?.code === 'datamatrix') format = 'DATA_MATRIX';
  else if (preset?.code === 'pdf417') format = 'PDF417';
  else if (preset?.code === 'code39') format = 'CODE39';
  let displayFormat = preset?.code && preset.code !== 'code39' && preset.code !== 'code128' ? preset.code : null;
  let stopScan = null;

  const header = el('div', { class: 'topbar scan-header' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: () => { stopVideo(); navigate({ name: 'add' }); } }, ['←']),
    el('div', { class: 'scan-title' }, [
      preset ? el('span', { class: 'scan-brand' }, [preset.name]) : null,
      el('h1', {}, ['Scan barcode']),
    ]),
  ]);

  const video = el('video', { id: 'scanner-video', autoplay: true, playsinline: true, muted: true });
  let torchOn = false;
  const torchBtn = el('button', {
    class: 'torch-btn', style: 'display:none', 'aria-label': 'Toggle flashlight',
    onclick: async () => {
      const track = video._stream?.getVideoTracks?.()[0];
      if (!track) return;
      torchOn = !torchOn;
      try {
        await track.applyConstraints({ advanced: [{ torch: torchOn }] });
        torchBtn.textContent = torchOn ? '🔦 On' : '🔦 Light';
        torchBtn.classList.toggle('active', torchOn);
      } catch { torchOn = false; }
    },
  }, ['🔦 Light']);
  const viewfinder = el('div', { class: 'viewfinder' }, [video, el('div', { class: 'scan-frame' }), torchBtn]);
  const hint = el('div', { class: 'scan-hint' }, ['Point the camera at the barcode or QR code (or paste a screenshot)']);

  const nameInput = el('input', { type: 'text', placeholder: 'e.g. My pharmacy card', value: preset?.name || initialName || '' });
  const numInput = el('input', { type: 'text', inputmode: 'text', placeholder: 'Card number' });
  const colorRow = el('div', { class: 'color-row' });
  const COLORS = ['#ffffff', '#e11d48', '#00704a', '#004f9f', '#cc0000', '#5d6b2e', '#0088cf', '#1a3c8f', '#002d72', '#52525b'];
  for (const c of COLORS) {
    const dot = el('button', {
      type: 'button',
      class: `color-dot${c === color ? ' selected' : ''}`,
      style: `background:${c}${c === '#ffffff' ? ';border:1px solid #d4d4d8' : ''}`,
      onclick: () => {
        color = c;
        text = autoTextColor(c);
        colorRow.querySelectorAll('.color-dot').forEach((d) => d.classList.remove('selected'));
        dot.classList.add('selected');
      },
    });
    colorRow.append(dot);
  }

  let manualLogoPicker = null;
  let confirmLogoPicker = null;
  let logoOptOut = false;
  if (!preset) {
    manualLogoPicker = createLogoPicker({
      getQuery: () => nameInput.value,
      initialLogo: '',
      autoSelect: true,
      onChange: (val, meta) => {
        customLogo = val;
        if (meta?.manual && !val) logoOptOut = true;
        else if (val) logoOptOut = false;
      },
      onRemove: () => { logoOptOut = true; },
    });
    nameInput.addEventListener('input', () => manualLogoPicker.scheduleSearch());
  }

  const formatSelect = el('select', {
    onchange: (e) => {
      format = e.target.value;
      displayFormat = formatToDisplay(format);
      updateManualPreview();
    },
  }, FORMATS.map((f) => el('option', { value: f, selected: f === format ? '' : null }, [FORMAT_LABELS[f] || f])));

  const manualPreviewCanvas = el('canvas', { class: 'preview-canvas' });
  const manualWarn = el('div', { class: 'format-warn', style: 'display:none' });
  const manualPreviewWrap = el('div', { class: 'scan-preview', style: 'display:none' }, [manualPreviewCanvas]);

  const updateManualPreview = async () => {
    const val = numInput.value.trim();
    if (!val) { manualPreviewWrap.style.display = 'none'; manualWarn.style.display = 'none'; return; }
    const v = validateCode(format, val);
    manualWarn.textContent = v.reason;
    manualWarn.style.display = v.ok ? 'none' : '';
    const resolved = formatToDisplay(format) === 'barcode' ? format : formatToDisplay(format);
    resetCanvas(manualPreviewCanvas);
    manualPreviewCanvas.classList.toggle('qr', isSquare2D(resolved));
    const ok = await renderCode(manualPreviewCanvas, resolved, val, { scale: 3 });
    manualPreviewWrap.style.display = ok ? '' : 'none';
  };
  numInput.addEventListener('input', updateManualPreview);

  const save = async ({
    name, number, format: fmt, displayFormat: disp,
    brandPreset = preset, chosenLogo = customLogo, optedOut = logoOptOut,
  }) => {
    if (saving) return;
    saving = true;
    try {
      const cardName = (name || '').trim();
      const cardNumber = (number || '').trim();
      if (!cardName) { toast('Please enter a card name'); return; }
      if (!cardNumber) { toast('Please enter or scan a card number'); return; }
      const effectivePreset = brandPreset || (!chosenLogo && !optedOut ? findCatalogLogoMatch(cardName) : null);
      const dupe = await db.findActiveDuplicate({ name: cardName, number: cardNumber, logo: effectivePreset?.id || null });
      if (dupe && !confirm(`You already have this card — "${dupe.name}" with the same number.\n\nAdd anyway?`)) return;
      let idn;
      if (effectivePreset) {
        idn = identityOf(effectivePreset);
      } else if (chosenLogo && color === '#52525b') {
        idn = { color: '#ffffff', ink: '#ffffff', text: '#18181b' };
      } else {
        idn = { color, ink, text: autoTextColor(color) };
      }
      const cardId = uid();
      const card = normalizeCard({
        id: cardId, name: cardName, color: idn.color, ink: idn.ink, text: idn.text,
        format: fmt, number: cardNumber,
        ...(disp ? { displayFormat: disp } : {}),
        ...(chosenLogo && !effectivePreset ? { customLogo: chosenLogo } : {}),
        ...(optedOut && !chosenLogo && !effectivePreset ? { logoOptOut: true } : {}),
        ...(effectivePreset?.category ? { category: effectivePreset.category } : {}),
        notes: '', photos: [], archived: false, favorite: false,
        sort: (await db.listCards()).length, createdAt: Date.now(), logo: effectivePreset?.id || null,
      });
      await db.putCard(card);
      requestPersistQuietly();
      stopVideo();
      activeCleanup = null;
      navigate({ name: 'detail', justAdded: true, id: card.id }, { replace: true });
      if (!card.logo && !card.customLogo && !card.logoOptOut) {
        autoEnrichCardLogo(card.id);
      }
      prefetchStoreLocationsQuietly(card.id);
    } finally {
      saving = false;
    }
  };

  /* Scan confirmation: never silent auto-save. Supports bp1:/bpw1: QR transfers & prefix auto-branding. */
  let scanned = null;
  const confirmWrap = el('div', { class: 'scan-confirm', style: 'display:none', 'data-testid': 'scan-confirm' });
  const renderConfirm = () => {
    confirmLogoPicker?.destroy();
    confirmLogoPicker = null;
    confirmWrap.innerHTML = '';
    if (!scanned) return;
    const mapped = mapScanFormat(scanned.format);
    let chosenFormat = mapped.format;
    const normalizedText = normalizeScannedValue(chosenFormat, scanned.text);
    let matchedBrand = !preset ? matchCardPrefix(normalizedText, scanned.text) : null;

    const previewCanvas = el('canvas', { class: 'preview-canvas' });
    const drawPreview = async () => {
      const disp = formatToDisplay(chosenFormat);
      const code = disp === 'barcode' ? chosenFormat : disp;
      resetCanvas(previewCanvas);
      previewCanvas.classList.toggle('qr', isSquare2D(code));
      await renderCode(previewCanvas, code, normalizedText, { scale: 3 });
    };
    drawPreview();

    const confirmNameIn = !preset
      ? el('input', {
          class: 'confirm-name-input', type: 'text', placeholder: 'Card name',
          'data-testid': 'scan-name-input',
          value: matchedBrand?.name || nameInput.value.trim() || initialName || 'Custom card',
        })
      : null;

    let confirmLogo = customLogo;
    let confirmOptOut = false;
    if (!preset && !matchedBrand && confirmNameIn) {
      const initVal = confirmNameIn.value.trim();
      confirmLogoPicker = createLogoPicker({
        getQuery: () => confirmNameIn.value,
        initialLogo: confirmLogo,
        autoSelect: true,
        onChange: (val, meta) => {
          confirmLogo = val;
          if (meta?.manual && !val) confirmOptOut = true;
          else if (val) confirmOptOut = false;
        },
        onRemove: () => { confirmOptOut = true; },
        autoSearch: Boolean(initVal && initVal !== 'Custom card' && initVal.length >= 2),
      });
      confirmNameIn.addEventListener('input', () => confirmLogoPicker?.scheduleSearch());
    }

    const clearMatchBtn = matchedBrand ? el('button', {
      type: 'button', class: 'clear-match-btn',
      onclick: () => {
        matchedBrand = null;
        if (confirmNameIn) confirmNameIn.value = nameInput.value.trim() || initialName || 'Custom card';
        clearMatchBtn.remove();
        if (confirmNameIn && !confirmLogoPicker) {
          confirmLogoPicker = createLogoPicker({
            getQuery: () => confirmNameIn.value,
            initialLogo: confirmLogo,
            autoSelect: true,
            onChange: (val, meta) => {
              confirmLogo = val;
              if (meta?.manual && !val) confirmOptOut = true;
              else if (val) confirmOptOut = false;
            },
            onRemove: () => { confirmOptOut = true; },
          });
          confirmNameIn.addEventListener('input', () => confirmLogoPicker?.scheduleSearch());
          confirmNameIn.parentElement?.after(el('div', { class: 'field', style: 'text-align:left' }, [
            el('label', {}, ['Shop logo (optional)']),
            confirmLogoPicker.element,
          ]));
        }
      },
    }, [`Auto-detected ${matchedBrand.name} · Clear`]) : null;

    const confirmFmtSel = el('select', {
      class: 'confirm-fmt-select', 'aria-label': 'Detected format',
      onchange: (e) => { chosenFormat = e.target.value; drawPreview(); },
    }, FORMATS.map((f) => el('option', { value: f, selected: f === chosenFormat ? '' : null }, [FORMAT_LABELS[f] || f])));

    confirmWrap.append(
      el('div', { class: 'scan-confirm-box' }, [
        el('div', { class: 'scan-confirm-label' }, ['Code detected']),
        el('div', { class: 'scan-preview' }, [previewCanvas]),
        el('div', { class: `scan-confirm-value${normalizedText.length > 32 ? ' long' : ''}`, 'data-testid': 'scan-value' }, [normalizedText]),
        el('div', { class: 'scan-confirm-meta' }, [
          el('span', {}, ['Format: ']),
          confirmFmtSel,
        ]),
        clearMatchBtn,
        confirmNameIn
          ? el('div', { class: 'field', style: 'margin:10px 0 0;text-align:left' }, [el('label', {}, ['Card name']), confirmNameIn])
          : el('div', { class: 'scan-confirm-name' }, [`Saving as: ${preset.name}`]),
        confirmLogoPicker
          ? el('div', { class: 'field', style: 'text-align:left' }, [el('label', {}, ['Shop logo (optional)']), confirmLogoPicker.element])
          : null,
        el('div', { class: 'scan-confirm-actions' }, [
          el('button', {
            class: 'btn-primary', 'data-testid': 'scan-save',
            onclick: () => save({
              name: preset?.name || confirmNameIn?.value.trim() || 'Custom card',
              number: normalizedText,
              format: chosenFormat,
              displayFormat: formatToDisplay(chosenFormat),
              brandPreset: preset || matchedBrand,
              chosenLogo: matchedBrand ? '' : confirmLogo,
              optedOut: confirmOptOut,
            }),
          }, ['Save card']),
          el('button', {
            class: 'btn-secondary', 'data-testid': 'scan-rescan',
            onclick: () => {
              confirmLogoPicker?.destroy(); confirmLogoPicker = null;
              scanned = null; confirmWrap.style.display = 'none';
              hint.textContent = 'Point the camera at the barcode or QR code (or paste a screenshot)';
              startScanner();
            },
          }, ['Rescan']),
        ]),
      ])
    );
  };

  const onScan = async ({ text: rawText, format: rawFormat }) => {
    if (scanned || saving) return;
    const now = Date.now();
    if (rawText === lastDecode.text && now - lastDecode.at < 3000) return;
    lastDecode = { text: rawText, at: now };

    // Intercept Bonus Point share / wallet transfer QR codes seamlessly.
    const single = decodeCardShare(rawText);
    if (single) {
      stopVideo();
      openImportSheet([single]);
      return;
    }
    if (String(rawText || '').startsWith('bpw1:') || String(rawText || '').startsWith('bpw0:')) {
      const bundle = await decodeWalletTransfer(rawText);
      if (bundle?.length) {
        stopVideo();
        openImportSheet(bundle);
        return;
      }
    }

    scanned = { text: rawText, format: rawFormat };
    stopVideo();
    renderConfirm();
    confirmWrap.style.display = '';
    hint.textContent = 'Check the code, then save or rescan';
  };
  let lastDecode = { text: null, at: 0 };
  let saving = false;

  const scanEventHandler = (e) => onScan(e.detail || {});
  window.addEventListener('bp-scan', scanEventHandler);

  const pasteHandler = async (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type?.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        try {
          hint.textContent = 'Reading pasted image…';
          const { text: decodedText, format: rawFmt } = await decodeImageFile(file);
          onScan({ text: decodedText, format: rawFmt, source: 'paste' });
        } catch {
          hint.textContent = 'No code found in pasted image.';
        }
        break;
      }
    }
  };
  window.addEventListener('paste', pasteHandler);

  const startScanner = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      hint.textContent = 'Camera unavailable — enter the number manually below.';
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = stream;
      await video.play();
      const track = stream.getVideoTracks?.()[0];
      if (track?.getCapabilities?.()?.torch) torchBtn.style.display = '';
      stopScan = await startScan(video, onScan, (err) => {
        hint.textContent = 'Scanner error — enter the number manually';
        console.warn(err);
      });
      video._stream = stream;
    } catch (e) {
      hint.textContent = 'Camera unavailable — enter the number manually below.';
      console.warn(e);
    }
  };
  const stopVideo = () => {
    torchBtn.style.display = 'none';
    video._stream?.getTracks().forEach((t) => t.stop());
    stopScan?.();
    manualLogoPicker?.destroy();
    confirmLogoPicker?.destroy();
    window.removeEventListener('bp-scan', scanEventHandler);
    window.removeEventListener('paste', pasteHandler);
  };

  const manualForm = el('form', {
    class: 'form scan-form', style: 'display:none',
    onsubmit: (e) => { e.preventDefault(); save({ name: nameInput.value, number: numInput.value, format, displayFormat }); numInput.value = ''; },
  }, [
    !preset ? el('div', { class: 'field' }, [el('label', {}, ['Name']), nameInput]) : null,
    el('div', { class: 'field' }, [el('label', {}, ['Card number']), numInput]),
    !preset ? el('div', { class: 'field' }, [el('label', {}, ['Color']), colorRow]) : null,
    !preset && manualLogoPicker ? el('div', { class: 'field' }, [el('label', {}, ['Shop logo']), manualLogoPicker.element]) : null,
    el('div', { class: 'field' }, [el('label', {}, ['Barcode format']), formatSelect]),
    manualWarn,
    manualPreviewWrap,
    el('button', { class: 'btn-primary', type: 'submit' }, ['Save card']),
  ]);

  const manualRow = el('button', {
    class: 'scan-row', onclick: () => {
      manualForm.style.display = manualForm.style.display === 'none' ? '' : 'none';
      if (manualForm.style.display !== 'none') {
        numInput.focus();
        if (manualLogoPicker && nameInput.value.trim().length >= 2) manualLogoPicker.runSearch();
      }
    },
  }, [el('span', { class: 'scan-row-ico' }, ['✏️']), el('span', { class: 'scan-row-label' }, ['Enter card number manually']), el('span', { class: 'chev' }, ['›'])]);

  const uploadRow = el('button', {
    class: 'scan-row', onclick: () => {
      const input = el('input', { type: 'file', accept: 'image/*' });
      input.onchange = async () => {
        if (!input.files?.[0]) return;
        try {
          hint.textContent = 'Reading image…';
          const { text: decodedText, format: rawFormat } = await decodeImageFile(input.files[0]);
          onScan({ text: decodedText, format: rawFormat, source: 'image' });
        } catch (e) {
          hint.textContent = 'No code found in that image — try the camera or manual entry.';
          console.warn(e);
        }
      };
      input.click();
    },
  }, [el('span', { class: 'scan-row-ico' }, ['🖼️']), el('span', { class: 'scan-row-label' }, ['Upload image of card']), el('span', { class: 'chev' }, ['›'])]);

  app.append(header, viewfinder, hint, confirmWrap,
    el('div', { class: 'scan-actions' }, [manualRow, uploadRow]),
    manualForm);

  activeCleanup = stopVideo;
  startScanner();
  window.addEventListener('pagehide', stopVideo, { once: true });
}

/* ---------------- Edit card ---------------- */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
    fr.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

function canvasToCompactDataUrl(c) {
  let out = c.toDataURL('image/png');
  if (out.length > 90_000) {
    const webp = c.toDataURL('image/webp', 0.86);
    if (webp.startsWith('data:image/webp') && webp.length < out.length) out = webp;
  }
  if (out.length > 140_000) {
    const jpg = c.toDataURL('image/jpeg', 0.85);
    if (jpg.startsWith('data:image/jpeg')) out = jpg;
  }
  return out;
}

async function shrinkLogoIcon(file) {
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '');
  if (isSvg) {
    const rawSvg = await file.text();
    const safeSvg = rawSvg
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
    if (!/<svg\b/i.test(safeSvg)) throw new Error('Invalid SVG file');
    const bytes = new TextEncoder().encode(safeSvg);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const svgDataUrl = `data:image/svg+xml;base64,${btoa(bin)}`;
    try {
      const img = await loadImageElement(svgDataUrl);
      const max = 192;
      const w = img.naturalWidth || img.width || 192;
      const h = img.naturalHeight || img.height || 192;
      const scale = Math.min(1, max / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const out = canvasToCompactDataUrl(c);
      if (out.startsWith('data:image/') && out.length > 25) return out;
    } catch {}
    if (svgDataUrl.length <= 280_000) return svgDataUrl;
    throw new Error('SVG logo too large');
  }

  let source = null;
  let w = 0, h = 0;
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      source = bmp;
      w = bmp.width;
      h = bmp.height;
    }
  } catch {}

  let rawDataUrl = '';
  if (!source) {
    rawDataUrl = await readFileAsDataUrl(file);
    try {
      const img = await loadImageElement(rawDataUrl);
      source = img;
      w = img.naturalWidth || img.width || 128;
      h = img.naturalHeight || img.height || 128;
    } catch {}
  }

  if (source && w > 0 && h > 0) {
    const max = 192;
    const scale = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
    const out = canvasToCompactDataUrl(c);
    if (out.startsWith('data:image/') && out.length > 20) return out;
  }

  if (!rawDataUrl) rawDataUrl = await readFileAsDataUrl(file);
  if (/^data:image\//i.test(rawDataUrl) && rawDataUrl.length <= 320_000) return rawDataUrl;
  throw new Error('Unsupported or oversized image');
}

async function renderEdit(id, { autoSearchLogo = false } = {}) {
  const card = await db.getCard(id);
  if (!card) return goList();
  const header = el('div', { class: 'topbar' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: () => navigate({ name: 'detail', id }) }, ['←']),
    el('h1', {}, ['Edit card']),
  ]);

  const currentResolved = resolveCode(card, null);
  const initialFmt = FORMATS.includes(card.format) && !(card.displayFormat && ['qr', 'aztec', 'datamatrix', 'pdf417'].includes(card.displayFormat))
    ? card.format
    : ({ qr: 'QR', aztec: 'AZTEC', datamatrix: 'DATA_MATRIX', pdf417: 'PDF417' }[currentResolved] || card.format || 'CODE128');

  let chosenColor = card.color || '#52525b';
  let userPickedColor = false;
  let chosenLogo = card.customLogo || (typeof card.customIcon === 'string' && card.customIcon.startsWith('data:image/') ? card.customIcon : '');
  let logoOptOut = Boolean(card.logoOptOut);
  let activeCatalogLogo = card.logo || null;

  const nameInput = el('input', { type: 'text', value: card.name, 'aria-label': 'Card name' });
  const numInput = el('input', { type: 'text', value: card.number, 'aria-label': 'Card number' });
  const copyNumBtn = el('button', {
    type: 'button', class: 'copy-num-btn', 'data-testid': 'copy-number-btn',
    'aria-label': 'Copy card number', title: 'Copy card number',
    onclick: async () => {
      try {
        await navigator.clipboard?.writeText(numInput.value || '');
        toast('Card number copied');
      } catch { toast(numInput.value || ''); }
    },
  }, ['📋']);
  const formatSelect = el('select', { 'aria-label': 'Barcode format' },
    FORMATS.map((f) => el('option', { value: f, selected: f === initialFmt ? '' : null }, [FORMAT_LABELS[f] || f])));

  const colorRow = el('div', { class: 'color-row' });
  const COLORS = ['#ffffff', '#e11d48', '#00704a', '#004f9f', '#cc0000', '#5d6b2e', '#0088cf', '#1a3c8f', '#002d72', '#52525b'];
  for (const c of COLORS) {
    const dot = el('button', {
      type: 'button',
      class: `color-dot${c === chosenColor ? ' selected' : ''}`,
      style: `background:${c}${c === '#ffffff' ? ';border:1px solid #d4d4d8' : ''}`,
      onclick: () => {
        chosenColor = c;
        userPickedColor = true;
        colorRow.querySelectorAll('.color-dot').forEach((d) => d.classList.remove('selected'));
        dot.classList.add('selected');
      },
    });
    colorRow.append(dot);
  }

  const editLogoPicker = createLogoPicker({
    getQuery: () => nameInput.value,
    initialLogo: chosenLogo,
    hasBuiltinLogo: Boolean(activeCatalogLogo),
    autoSelect: !activeCatalogLogo && !chosenLogo && !logoOptOut,
    onChange: (val) => {
      chosenLogo = val;
      if (val) {
        logoOptOut = false;
        if (!userPickedColor && chosenColor === '#52525b') chosenColor = '#ffffff';
      }
    },
    onRemove: () => {
      if (!activeCatalogLogo) logoOptOut = true;
    },
    autoSearch: autoSearchLogo || (!activeCatalogLogo && !chosenLogo && !logoOptOut),
  });
  nameInput.addEventListener('input', () => editLogoPicker.scheduleSearch());
  activeCleanup = () => editLogoPicker?.destroy();

  // Collapsed progressive-disclosure drawer for Voucher credit, PIN, Expiry & Category.
  let isVoucher = isVoucherCard(card);
  const curCat = effectiveCategory(card);
  const voucherCheck = el('input', {
    type: 'checkbox',
    'data-testid': 'edit-voucher-toggle',
    ...(isVoucher ? { checked: '' } : {}),
  });
  const catSelect = el('select', { 'aria-label': 'Category', 'data-testid': 'edit-category' }, [
    el('option', { value: '' }, ['Auto / None']),
    ...CATEGORIES.map((c) => el('option', { value: c.id, selected: c.id === curCat ? '' : null }, [`${c.icon} ${c.label}`])),
  ]);
  const currInput = el('input', { type: 'text', maxlength: 4, value: card.balance?.currency || '£', placeholder: '£', 'aria-label': 'Currency' });
  const balInput = el('input', {
    type: 'number', step: '0.01', min: '0', placeholder: 'e.g. 25.00',
    value: Number.isFinite(card.balance?.amount) ? String(card.balance.amount) : '',
    'aria-label': 'Balance amount', 'data-testid': 'edit-balance',
  });
  const balanceFieldsWrap = el('div', {
    class: 'field-row',
    'data-testid': 'edit-balance-fields',
    style: isVoucher ? '' : 'display:none',
  }, [
    el('div', { class: 'field', style: 'flex:0 0 84px' }, [el('label', {}, ['Currency']), currInput]),
    el('div', { class: 'field', style: 'flex:1' }, [el('label', {}, ['Credit / Balance']), balInput]),
  ]);

  const syncVoucherVisibility = () => {
    balanceFieldsWrap.style.display = isVoucher ? '' : 'none';
  };
  voucherCheck.addEventListener('change', () => {
    isVoucher = voucherCheck.checked;
    if (isVoucher && catSelect.value !== 'gift') catSelect.value = 'gift';
    else if (!isVoucher && catSelect.value === 'gift') catSelect.value = '';
    syncVoucherVisibility();
  });
  catSelect.addEventListener('change', () => {
    if (catSelect.value === 'gift') {
      isVoucher = true;
      voucherCheck.checked = true;
    } else if (catSelect.value !== '') {
      isVoucher = false;
      voucherCheck.checked = false;
    }
    syncVoucherVisibility();
  });

  const pinInput = el('input', {
    type: 'text', placeholder: 'Optional gift card PIN',
    value: card.pin || '', 'aria-label': 'Card PIN', 'data-testid': 'edit-pin',
  });
  const expInput = el('input', {
    type: 'date', value: card.expiresAt || '', 'aria-label': 'Expiry date', 'data-testid': 'edit-expiry',
  });

  const hasExtras = Boolean(isVoucher || card.balance || card.pin || card.expiresAt || card.category);
  const moreDrawer = el('details', { class: 'more-fields', ...(hasExtras ? { open: '' } : {}) }, [
    el('summary', { 'data-testid': 'edit-more-summary' }, ['More details (Voucher credit, PIN, Expiry, Category)']),
    el('div', { class: 'more-fields-body' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Category']), catSelect]),
      el('label', { class: 'voucher-toggle' }, [voucherCheck, el('span', {}, ['This is a voucher / gift card'])]),
      balanceFieldsWrap,
      el('div', { class: 'field' }, [el('label', {}, ['PIN / Security Code']), pinInput]),
      el('div', { class: 'field' }, [el('label', {}, ['Expiry Date']), expInput]),
    ]),
  ]);

  const previewCanvas = el('canvas', { class: 'preview-canvas' });
  const previewWrap = el('div', { class: 'scan-preview' }, [previewCanvas]);
  const warnEl = el('div', { class: 'format-warn', style: 'display:none' });

  const updatePreview = async () => {
    const fmt = formatSelect.value;
    const val = numInput.value.trim();
    const v = validateCode(fmt, val);
    warnEl.textContent = v.reason;
    warnEl.style.display = v.ok ? 'none' : '';
    const disp = formatToDisplay(fmt);
    const code = disp === 'barcode' ? fmt : disp;
    resetCanvas(previewCanvas);
    previewCanvas.classList.toggle('qr', isSquare2D(code));
    const ok = val ? await renderCode(previewCanvas, code, val, { scale: 3 }) : false;
    previewWrap.style.display = ok ? '' : 'none';
  };
  numInput.addEventListener('input', updatePreview);
  formatSelect.addEventListener('change', updatePreview);
  updatePreview();

  app.append(header, el('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); save(); } }, [
    el('div', { class: 'field' }, [el('label', {}, ['Name']), nameInput]),
    el('div', { class: 'field' }, [el('label', {}, ['Card number']), el('div', { class: 'input-with-btn' }, [numInput, copyNumBtn])]),
    el('div', { class: 'field' }, [el('label', {}, ['Barcode format']), formatSelect]),
    el('div', { class: 'field' }, [el('label', {}, ['Color']), colorRow]),
    el('div', { class: 'field' }, [el('label', {}, ['Shop logo']), editLogoPicker.element]),
    moreDrawer,
    warnEl,
    previewWrap,
    el('button', { class: 'btn-primary', type: 'submit' }, ['Save']),
  ]));
  async function save() {
    const num = numInput.value.trim();
    if (!num) return toast('Please enter a card number');
    const fmt = formatSelect.value;
    const balNum = parseFloat(balInput.value);
    const nextBalance = isVoucher && balInput.value.trim() && Number.isFinite(balNum)
      ? { amount: Math.max(0, Math.round(balNum * 100) / 100), currency: currInput.value.trim() || '£', updatedAt: Date.now() }
      : undefined;
    const nextCard = normalizeCard({
      ...card,
      name: nameInput.value.trim() || card.name,
      number: num,
      format: fmt,
      displayFormat: formatToDisplay(fmt),
      color: chosenColor,
      text: autoTextColor(chosenColor),
      logo: activeCatalogLogo,
      customLogo: chosenLogo || undefined,
      logoOptOut: logoOptOut && !chosenLogo && !activeCatalogLogo ? true : undefined,
      isVoucher: Boolean(isVoucher),
      category: catSelect.value || (isVoucher ? 'gift' : undefined),
      balance: nextBalance,
      pin: pinInput.value.trim() || undefined,
      expiresAt: expInput.value || undefined,
    });
    delete nextCard.customIcon;
    if (!nextBalance) delete nextCard.balance;
    if (!pinInput.value.trim()) delete nextCard.pin;
    if (!expInput.value) delete nextCard.expiresAt;
    if (!catSelect.value && !isVoucher) delete nextCard.category;
    if (!chosenLogo) delete nextCard.customLogo;
    if (!logoOptOut || chosenLogo || activeCatalogLogo) delete nextCard.logoOptOut;
    await db.putCard(nextCard);
    toast('Saved');
    navigate({ name: 'detail', id }, { replace: true });
  }
}

/* ---------------- Store locations (Auto-fetched from internet, cached offline) ---------------- */
async function renderLocations(id) {
  const card = await db.getCard(id);
  if (!card) return goList();
  let locs = Array.isArray(card.locations) ? [...card.locations] : [];
  let userPos = null;
  let destroyed = false;
  let abortCtrl = null;
  activeCleanup = () => {
    destroyed = true;
    abortCtrl?.abort();
  };

  const statusEl = el('div', { class: 'loc-status', 'data-testid': 'loc-status' }, [
    locs.length ? `${locs.length} saved store location${locs.length === 1 ? '' : 's'} (ready offline)` : 'Finding nearby stores…',
  ]);
  const areaInput = el('input', {
    type: 'search',
    placeholder: 'Search town, city or postcode…',
    'aria-label': 'Town, city or postcode',
    'data-testid': 'loc-area-input',
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadOnlineLocations({ area: areaInput.value.trim(), useGps: false });
      }
    },
  });
  const searchAreaBtn = el('button', {
    type: 'button',
    class: 'logo-action-btn',
    'data-testid': 'loc-search-btn',
    onclick: () => loadOnlineLocations({ area: areaInput.value.trim(), useGps: false }),
  }, ['🔍 Find']);

  const saveCardLocations = async (nextLocs) => {
    const latest = (await db.getCard(id)) || card;
    const next = { ...latest, locations: nextLocs };
    if (!nextLocs.length) delete next.locations;
    await db.putCard(next);
    cachedNearby = null;
    nearbyChecked = false;
  };
  const listWrap = el('div');
  const draw = () => {
    listWrap.innerHTML = '';
    if (!locs.length) {
      listWrap.append(el('div', { class: 'empty-state', style: 'padding-top:28px' }, [
        el('div', { class: 'big-ico' }, ['📍']),
        el('div', { class: 'caption', style: 'padding-bottom:16px' }, [
          'Search your town or allow location access to load nearby stores automatically for offline quick-open.',
        ]),
      ]));
      return;
    }
    locs.forEach((l, i) => {
      const dist = userPos ? formatDistance(distanceMeters(userPos, l)) : '';
      const subParts = [l.address || `${l.lat.toFixed(4)}, ${l.lng.toFixed(4)}`, dist].filter(Boolean);
      const mapUrl = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(l.lat)}&mlon=${encodeURIComponent(l.lng)}#map=16/${encodeURIComponent(l.lat)}/${encodeURIComponent(l.lng)}`;
      listWrap.append(el('div', { class: 'row-card', 'data-testid': 'loc-item' }, [
        el('div', { class: 'row-value' }, [
          el('div', { class: 'row-title' }, [l.label || `Store ${i + 1}`]),
          el('div', { class: 'loc-meta' }, [subParts.join(' · ')]),
        ]),
        el('a', {
          class: 'loc-map-link', href: mapUrl, target: '_blank', rel: 'noopener noreferrer',
          'aria-label': `Open ${l.label || 'store'} on map`,
        }, ['🗺️ Map']),
        el('button', {
          class: 'icon-btn', 'aria-label': 'Remove store location',
          onclick: async () => {
            locs.splice(i, 1);
            await saveCardLocations(locs);
            draw();
          },
        }, ['✕']),
      ]));
    });
  };
  draw();

  async function loadOnlineLocations({ area = '', useGps = true } = {}) {
    if (destroyed) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      statusEl.textContent = locs.length
        ? 'Offline — showing saved store locations'
        : 'Offline — connect to the internet to look up nearby stores';
      return;
    }
    abortCtrl?.abort();
    abortCtrl = new AbortController();
    statusEl.textContent = area
      ? `Finding ${card.name} stores in "${area}"…`
      : `Finding nearby ${card.name} stores…`;

    if (useGps && !area && !userPos) {
      try { userPos = await getCurrentPositionOnce(4000); } catch {}
    }
    if (destroyed) return;

    try {
      const region = await effectiveRegion();
      const res = await fetchStoreLocations(card.name, {
        lat: userPos?.lat,
        lng: userPos?.lng,
        region,
        area,
        signal: abortCtrl.signal,
      });
      if (destroyed) return;
      if (res.offline) {
        statusEl.textContent = locs.length
          ? 'Offline — showing saved store locations'
          : 'Offline — connect to look up nearby stores';
        return;
      }
      if (!res.locations.length) {
        statusEl.textContent = 'No stores matched — try entering your town/postcode or pin your spot below';
        return;
      }
      locs = mergeStoreLocations(locs, res.locations);
      await saveCardLocations(locs);
      statusEl.textContent = `${locs.length} store location${locs.length === 1 ? '' : 's'} saved for offline use`;
      draw();
    } catch (err) {
      if (err?.name === 'AbortError' || destroyed) return;
      statusEl.textContent = 'Could not load stores right now — saved locations shown below';
    }
  }

  const header = el('div', { class: 'topbar' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: () => navigate({ name: 'detail', id }) }, ['←']),
    el('h1', {}, ['Store locations']),
    el('button', {
      class: 'icon-btn', 'aria-label': 'Refresh store locations', title: 'Refresh stores',
      onclick: () => loadOnlineLocations({ area: areaInput.value.trim(), useGps: !areaInput.value.trim() }),
    }, ['↻']),
  ]);

  const pinBtn = el('button', {
    class: 'btn-secondary', 'data-testid': 'pin-store-btn', style: 'width:100%',
    onclick: async () => {
      if (locs.length >= 25) { toast('Maximum 25 store locations per card'); return; }
      toast('Getting current location…');
      try {
        const pos = await getCurrentPositionOnce();
        userPos = pos;
        const label = prompt('Optional store label (e.g. High St):', '') || '';
        locs.unshift({ lat: pos.lat, lng: pos.lng, label: label.trim().slice(0, 60) || card.name });
        locs = locs.slice(0, 25);
        await saveCardLocations(locs);
        toast('Store location pinned');
        draw();
      } catch {
        toast('Location permission denied or unavailable');
      }
    },
  }, ['📍 Pin my current spot']);

  app.append(
    header,
    el('div', { class: 'loc-search-bar' }, [areaInput, searchAreaBtn]),
    statusEl,
    listWrap,
    el('div', { class: 'form', style: 'padding-top:10px' }, [pinBtn]),
  );

  if (!locs.length) {
    loadOnlineLocations({ useGps: true });
  } else {
    hasGrantedGeoPermission().then(async (ok) => {
      if (!ok || destroyed) return;
      try {
        userPos = await getCurrentPositionOnce(3000);
        if (!destroyed) draw();
      } catch {}
    });
  }
}

/* ---------------- Duplicate cards ---------------- */
async function renderDuplicates() {
  const groups = await db.duplicateGroups();
  app.append(
    el('div', { class: 'topbar' }, [
      el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: goSettings }, ['←']),
      el('h1', {}, ['Duplicate cards']),
    ]),
  );
  if (!groups.length) {
    app.append(el('div', { class: 'empty-state' }, [
      el('div', { class: 'big-ico' }, ['✨']),
      el('div', { class: 'caption' }, ['No duplicate cards found']),
    ]));
    return;
  }
  app.append(el('div', { class: 'caption', style: 'padding:4px 24px 0' },
    ['These cards share the same brand and number. Keep one, delete the rest — nothing is removed without your confirmation.']));
  for (const group of groups) {
    const wrap = el('div', { class: 'dupe-group' }, [
      el('div', { class: 'dupe-head' }, [`${group.length}× ${group[0].name}`]),
    ]);
    group.forEach((c, i) => {
      wrap.append(el('div', { class: 'dupe-row' }, [
        el('span', { class: 'arch-dot', style: `background:${c.color}` }),
        el('div', { class: 'row-value' }, [
          el('div', { class: 'row-title' }, [i === 0 ? 'Keep (oldest)' : `Duplicate · ${new Date(c.createdAt || Date.now()).toLocaleDateString()}`]),
          el('div', { style: 'font-size:12px;color:var(--muted)' }, [c.number || '']),
        ]),
      ]));
    });
    wrap.append(el('button', {
      class: 'btn-primary', 'data-testid': 'dupe-fix',
      onclick: async () => {
        const extras = group.slice(1);
        if (!confirm(`Keep one "${group[0].name}" and permanently delete the other ${extras.length}? This cannot be undone.`)) return;
        for (const c of extras) await db.deleteCard(c.id);
        toast(`Deleted ${extras.length} duplicate(s)`);
        render();
      },
    }, [`Keep 1, delete ${group.length - 1} duplicates`]));
    app.append(wrap);
  }
}

/* ---------------- Print backup sheet ---------------- */
async function renderPrintSheet() {
  const cards = sortCards(await db.listCards(), 'az');
  const header = el('div', { class: 'topbar no-print' }, [
    el('button', { class: 'icon-btn back', 'aria-label': 'Back', onclick: goSettings }, ['←']),
    el('h1', {}, ['Print backup sheet']),
    el('button', { class: 'icon-btn', 'aria-label': 'Print', onclick: () => window.print?.() }, ['🖨️']),
  ]);

  const grid = el('div', { class: 'print-grid', 'data-testid': 'print-grid' });
  if (!cards.length) {
    grid.append(el('div', { class: 'empty-state', style: 'grid-column:1/-1' }, [
      el('div', { class: 'caption' }, ['No active cards to print']),
    ]));
  } else {
    for (const c of cards) {
      const preset = c.logo ? CATALOG.find((x) => x.id === c.logo) : null;
      const code = resolveCode(c, preset);
      const val = (code !== 'barcode' && !['CODE128', 'EAN13', 'EAN8', 'UPC', 'UPCE', 'CODE39', 'CODE93', 'ITF', 'ITF14', 'CODABAR'].includes(code) && c.payload)
        ? c.payload : (c.number || '');
      const canvas = el('canvas', { class: isSquare2D(code) ? 'qr preview-canvas' : 'barcode preview-canvas' });
      grid.append(el('div', { class: 'print-card' }, [
        el('div', { class: 'print-name' }, [c.name]),
        canvas,
        el('div', { class: 'print-num' }, [groupNumber(c.number || '')]),
      ]));
      renderCode(canvas, code, val, { scale: 2 });
    }
  }

  app.append(
    header,
    el('div', { class: 'form no-print', style: 'padding-bottom:10px' }, [
      el('button', { class: 'btn-primary', onclick: () => window.print?.() }, ['🖨️ Print / Save PDF']),
    ]),
    grid,
  );
}

/* ---------------- Wallet transfer modal ---------------- */
async function openTransferModal() {
  document.querySelector('.share-modal')?.remove();
  const cards = (await db.listCards()).filter((c) => !c.archived);
  if (!cards.length) { toast('Add at least one card first'); return; }
  const payload = await encodeWalletTransfer(cards);
  const qrFits = payload.length <= 2200;
  const qrCanvas = qrFits ? el('canvas', { class: 'qr preview-canvas' }) : null;
  const close = () => { modal.remove(); window.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('keydown', onKey);

  const modal = el('div', {
    class: 'share-modal', 'data-testid': 'transfer-modal', role: 'dialog', 'aria-label': 'Transfer wallet',
    onclick: (e) => { if (e.target === modal) close(); },
  }, [
    el('div', { class: 'share-sheet' }, [
      el('div', { class: 'share-head' }, [
        el('strong', {}, [`Transfer ${cards.length} card${cards.length === 1 ? '' : 's'}`]),
        el('button', { class: 'icon-btn', 'aria-label': 'Close transfer dialog', onclick: close }, ['✕']),
      ]),
      el('div', { class: 'caption', style: 'padding:4px 0 10px' }, [
        qrFits
          ? 'Scan this QR with Bonus Point on your new phone, or share the backup file directly.'
          : 'Your wallet is too large for a single QR code — share the backup file directly to your new phone.',
      ]),
      qrFits ? el('div', { class: 'scan-preview' }, [qrCanvas]) : null,
      el('button', {
        class: 'btn-primary',
        onclick: async () => {
          const json = await db.export();
          const res = await shareBackupFile(json, `bonuspoint-backup-${new Date().toISOString().slice(0, 10)}.json`, 'Bonus Point Wallet Backup');
          toast(res === 'shared' ? 'Backup shared' : res === 'downloaded' ? 'Backup downloaded' : 'Cancelled');
        },
      }, ['📲 Share backup file']),
    ]),
  ]);
  document.body.append(modal);
  if (qrFits && qrCanvas) renderCode(qrCanvas, 'qr', payload, { scale: 3 });
}

function goSettings() { navigate({ name: 'settings' }); }

/* ---------------- Settings ---------------- */
async function renderSettings() {
  const header = el('div', { class: 'topbar' }, [el('h1', {}, ['Settings'])]);

  const stored = (await db.getSetting('region')) || 'auto';
  const detected = detectRegion();
  const regionRow = el('div', { class: 'static-row region-row' }, [
    el('span', {}, ['🌏 Region']),
    (() => {
      const sel = el('select', { 'data-testid': 'region-select', class: 'region-select', onchange: async (e) => { await db.putSetting('region', e.target.value); toast(e.target.value === 'auto' ? `Region: auto (${detected})` : `Region: ${e.target.value}`); } },
        REGIONS.map((r) => el('option', { value: r.id, selected: r.id === stored ? '' : null }, [r.id === 'auto' ? `Auto (${detected})` : r.label])));
      return sel;
    })(),
  ]);

  // Keep exact 0..5 button order in first settings-group for consistency & smoke checks.
  const group = el('div', { class: 'settings-group' }, [
    regionRow,
    el('button', {
      onclick: async () => {
        const json = await db.export();
        const res = await shareBackupFile(json, `bonuspoint-backup-${new Date().toISOString().slice(0, 10)}.json`);
        if (res !== 'cancelled') toast('Backup exported');
      },
    }, ['⬇️ Export backup (JSON)']),
    el('button', {
      onclick: () => {
        const input = el('input', { type: 'file', accept: '.json,.csv,.pkpass,application/json,text/csv,application/vnd.apple.pkpass' });
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file) return;
          try {
            if (file.name.toLowerCase().endsWith('.pkpass') || file.type === 'application/vnd.apple.pkpass') {
              const card = normalizeCard({ ...parsePkPassBytes(await file.arrayBuffer()), id: uid(), createdAt: Date.now() });
              await db.putCard(card);
              toast(`Imported ${card.name}`);
              render();
              return;
            }
            const raw = await file.text();
            const n = await db.importAuto(raw, () => prompt('Enter backup passphrase:') || '');
            toast(`Imported ${n} cards`);
            render();
          } catch (e) { toast('Import failed: ' + e.message); }
        };
        input.click();
      },
    }, ['⬆️ Import backup (JSON / CSV / .pkpass)']),
    el('button', {
      'aria-label': 'Toggle dark theme',
      onclick: () => {
        document.body.classList.toggle('dark');
        localStorage.setItem('bp-theme', document.body.classList.contains('dark') ? 'dark' : 'light');
        updateThemeColorMeta();
        render();
      },
    }, [`🌙 Dark theme: ${document.body.classList.contains('dark') ? 'On' : 'Off'}`]),
    el('button', {
      'data-testid': 'duplicates-row',
      onclick: async () => {
        const groups = await db.duplicateGroups();
        if (!groups.length) { toast('No duplicate cards found'); return; }
        navigate({ name: 'duplicates' });
      },
    }, ['👯 Duplicate cards']),
    el('button', {
      'data-testid': 'delete-all-btn',
      onclick: async () => {
        if (!confirm('Delete ALL cards? This cannot be undone.')) return;
        await db.clearCards(); toast('All cards deleted'); render();
      },
    }, ['🗑 Delete all data']),
  ]);

  const cardCount = (await db.listCards()).length;
  let persisted = false;
  try { persisted = await navigator.storage?.persisted?.(); } catch {}
  const autoBright = localStorage.getItem('bp-autobright') === '1';
  const nearbyOn = localStorage.getItem('bp-nearby') !== 'off';
  const hasPin = Boolean(await db.getSetting('pinLock'));

  const group2 = el('div', { class: 'settings-group' }, [
    el('button', {
      'data-testid': 'export-encrypted',
      onclick: async () => {
        const p1 = prompt('Choose a passphrase (min 4 characters) to encrypt your backup:');
        if (!p1) return;
        const p2 = prompt('Confirm passphrase:');
        if (p1 !== p2) { toast('Passphrases did not match'); return; }
        try {
          const enc = await db.exportEncrypted(p1);
          const res = await shareBackupFile(enc, `bonuspoint-encrypted-${new Date().toISOString().slice(0, 10)}.bpenc.json`);
          if (res !== 'cancelled') toast('Encrypted backup exported');
        } catch (e) { toast('Encryption failed: ' + e.message); }
      },
    }, ['🔒 Export encrypted backup']),
    el('button', {
      'data-testid': 'transfer-wallet',
      onclick: () => openTransferModal(),
    }, ['📲 Transfer wallet to another device']),
    el('button', {
      'data-testid': 'print-sheet-btn',
      onclick: () => navigate({ name: 'print' }),
    }, ['🖨️ Print backup sheet']),
    el('button', {
      'data-testid': 'autobright-btn',
      onclick: () => {
        const next = localStorage.getItem('bp-autobright') !== '1';
        localStorage.setItem('bp-autobright', next ? '1' : '0');
        toast(`Auto-Bright on open: ${next ? 'On' : 'Off'}`);
        render();
      },
    }, [`🔆 Auto-Bright on open: ${autoBright ? 'On' : 'Off'}`]),
    el('button', {
      'data-testid': 'nearby-toggle-btn',
      onclick: () => {
        const nextOff = localStorage.getItem('bp-nearby') !== 'off';
        localStorage.setItem('bp-nearby', nextOff ? 'off' : 'on');
        cachedNearby = null;
        toast(`Nearby store hints: ${nextOff ? 'Off' : 'On'}`);
        render();
      },
    }, [`📍 Nearby store hints: ${nearbyOn ? 'On' : 'Off'}`]),
    el('button', {
      'data-testid': 'pin-lock-btn',
      onclick: async () => {
        const cur = await db.getSetting('pinLock');
        if (cur) {
          const p = prompt('Enter current PIN to disable lock:');
          if (!p) return;
          if (!(await verifyPin(p, cur))) { toast('Incorrect PIN'); return; }
          await db.putSetting('pinLock', null);
          localStorage.removeItem('bp-has-pin');
          sessionUnlocked = true;
          toast('App PIN lock disabled');
          render();
          return;
        }
        const p1 = prompt('Choose a 4–8 digit PIN to lock Bonus Point:');
        if (!p1) return;
        const p2 = prompt('Confirm PIN:');
        if (p1 !== p2) { toast('PINs did not match'); return; }
        try {
          const rec = await createPinRecord(p1);
          await db.putSetting('pinLock', rec);
          localStorage.setItem('bp-has-pin', '1');
          sessionUnlocked = true;
          toast('App PIN lock enabled');
          render();
        } catch (e) { toast(e.message); }
      },
    }, [`🔐 App PIN lock: ${hasPin ? 'On' : 'Off'}`]),
    el('button', {
      'data-testid': 'storage-persist-row',
      onclick: async () => {
        try {
          const ok = await navigator.storage?.persist?.();
          toast(ok ? 'Offline storage locked (persistent)' : 'Standard browser storage');
          render();
        } catch { toast('Storage persistence unavailable'); }
      },
    }, [`💾 Offline storage: ${persisted ? 'Persistent' : 'Standard'} · ${cardCount} card${cardCount === 1 ? '' : 's'}`]),
    !isAppInstalled() ? el('button', {
      'data-testid': 'install-app-btn',
      onclick: () => triggerInstall({ onToast: toast }),
    }, ['📲 Install app to Home Screen']) : null,
    el('button', {
      'data-testid': 'view-landing-btn',
      onclick: () => navigate({ name: 'landing' }),
    }, ['🌐 View landing & install page']),
  ]);

  app.append(header, group, group2,
    el('div', { class: 'settings-note' }, [
      `Bonus Point v${__APP_VERSION__} — offline-first loyalty card wallet.`,
      el('br'), 'No accounts. No ads. No tracking. Your cards never leave this device.',
    ]));
}

/* ---------------- Incoming share confirmation sheet ---------------- */
function openImportSheet(cards) {
  if (!cards?.length) return;
  document.querySelector('.share-modal')?.remove();
  const close = () => modal.remove();
  const label = cards.length === 1
    ? `Add shared card "${cards[0].name}"?`
    : `Import ${cards.length} shared cards?`;

  const modal = el('div', {
    class: 'share-modal', 'data-testid': 'import-sheet', role: 'dialog', 'aria-label': 'Import shared card',
    onclick: (e) => { if (e.target === modal) close(); },
  }, [
    el('div', { class: 'share-sheet' }, [
      el('div', { class: 'share-head' }, [
        el('strong', {}, [label]),
        el('button', { class: 'icon-btn', 'aria-label': 'Cancel', onclick: close }, ['✕']),
      ]),
      el('div', { class: 'caption', style: 'padding:4px 0 12px' }, [
        cards.length === 1
          ? `${formatLabel(cards[0].format)} · ${cards[0].number}`
          : cards.map((c) => c.name).slice(0, 5).join(', ') + (cards.length > 5 ? ` +${cards.length - 5} more` : ''),
      ]),
      el('div', { class: 'scan-confirm-actions' }, [
        el('button', {
          class: 'btn-primary', 'data-testid': 'import-sheet-save',
          onclick: async () => {
            let added = 0;
            let lastId = null;
            const sortBase = (await db.listCards()).length;
            for (const c of cards) {
              const dupe = await db.findActiveDuplicate({ name: c.name, number: c.number, logo: c.logo || null });
              if (dupe) { lastId = dupe.id; continue; }
              const card = normalizeCard({ ...c, id: uid(), sort: sortBase + added, createdAt: Date.now() });
              await db.putCard(card);
              lastId = card.id;
              added++;
            }
            requestPersistQuietly();
            close();
            toast(added ? `Added ${added} card${added === 1 ? '' : 's'}` : 'Card already in wallet');
            if (cards.length === 1 && lastId) navigate({ name: 'detail', id: lastId });
            else render();
          },
        }, ['Add to wallet']),
        el('button', { class: 'btn-secondary', onclick: close }, ['Cancel']),
      ]),
    ]),
  ]);
  document.body.append(modal);
}

async function checkIncomingHash() {
  const h = location.hash || '';
  if (!h.startsWith('#import=')) return;
  const raw = h.slice(8);
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch {}
  const single = decodeCardShare(raw);
  if (single) { openImportSheet([single]); return; }
  const multi = await decodeWalletTransfer(raw);
  if (multi?.length) openImportSheet(multi);
}
window.addEventListener('hashchange', checkIncomingHash);

/* ---------------- Optional PIN gate (off by default) ---------------- */
async function renderPinGate() {
  const rec = await db.getSetting('pinLock');
  if (!rec) {
    sessionUnlocked = true;
    localStorage.removeItem('bp-has-pin');
    render();
    return;
  }
  let entered = '';
  const dots = el('div', { class: 'pin-dots' }, ['Enter PIN']);
  const errEl = el('div', { class: 'format-warn', style: 'min-height:20px;text-align:center' });
  const refresh = () => {
    dots.textContent = entered ? '●'.repeat(entered.length) : 'Enter PIN';
  };
  const trySubmit = async () => {
    if (entered.length < 4) return;
    if (await verifyPin(entered, rec)) {
      sessionUnlocked = true;
      render();
      return;
    }
    errEl.textContent = 'Incorrect PIN';
    entered = '';
    refresh();
  };
  const pad = el('div', { class: 'pin-pad' });
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓']) {
    pad.append(el('button', {
      class: 'pin-key',
      onclick: async () => {
        errEl.textContent = '';
        if (k === '⌫') { entered = entered.slice(0, -1); refresh(); }
        else if (k === '✓') { await trySubmit(); }
        else if (entered.length < 8) {
          entered += k;
          refresh();
          if (entered.length === 4 || entered.length === 6) {
            if (await verifyPin(entered, rec)) { sessionUnlocked = true; render(); }
          }
        }
      },
    }, [k]));
  }
  app.append(el('div', { class: 'pin-gate', 'data-testid': 'pin-gate' }, [
    el('div', { class: 'big-ico' }, ['🔐']),
    el('h2', {}, ['Bonus Point Locked']),
    dots,
    errEl,
    pad,
  ]));
}

/* ---------------- Router ---------------- */
let renderGen = 0;
function render() {
  const gen = ++renderGen;
  activeCleanup?.();
  activeCleanup = null;
  const host = document.createElement('div');
  app = host;

  const v = state.view;
  if (v.name === 'landing') {
    document.body.classList.add('landing-mode');
    db.listCards()
      .catch(() => [])
      .then((cards) => {
        if (gen !== renderGen) return;
        const cleanup = renderLanding(host, {
          cardCount: Array.isArray(cards) ? cards.length : 0,
          onToast: toast,
          onLaunchApp: () => {
            try {
              const u = new URL(location.href);
              u.searchParams.set('app', '1');
              history.pushState({ view: { name: 'list' }, tab: 'cards' }, '', u.pathname + u.search + u.hash);
            } catch {}
            state.tab = 'cards';
            state.view = { name: 'list' };
            render();
          },
        });
        activeCleanup = cleanup;
        swapIn(host);
      });
    return;
  }

  document.body.classList.remove('landing-mode');
  if (!sessionUnlocked) {
    Promise.resolve(renderPinGate()).then(() => {
      if (gen !== renderGen) return;
      swapIn(host);
    });
    return;
  }

  const jobs = {
    list: () => renderCardsList(),
    detail: () => renderDetail(v.id),
    add: () => renderAdd(),
    number: () => renderNumber(v),
    edit: () => renderEdit(v.id, v),
    locations: () => renderLocations(v.id),
    duplicates: () => renderDuplicates(),
    'batch-import': () => renderBatchImport(v),
    print: () => renderPrintSheet(),
    settings: () => renderSettings(),
  };
  Promise.resolve(jobs[v.name] || jobs.list)
    .then((job) => job())
    .then(() => {
      if (gen !== renderGen) return;
      if (v.name !== 'print') renderNav();
      swapIn(host);
    })
    .catch((e) => {
      console.error(e);
      if (gen !== renderGen) return;
      host.innerHTML = '';
      host.append(el('div', { class: 'empty-state' }, [
        el('div', { class: 'big-ico' }, ['⚠️']),
        el('div', { style: 'font-weight:700;font-size:18px' }, ['Something went wrong']),
        el('button', { class: 'btn-red', onclick: () => navigate({ name: 'list' }, { replace: true }) }, ['Back to my cards']),
      ]));
      renderNav();
      swapIn(host);
    });
}

function swapIn(host) {
  const live = document.getElementById('app');
  live.innerHTML = '';
  live.append(host);
}

// Init theme: persisted choice wins, else follow the system preference.
if (localStorage.getItem('bp-theme') === 'dark'
  || (!localStorage.getItem('bp-theme') && window.matchMedia?.('(prefers-color-scheme: dark)').matches)) {
  document.body.classList.add('dark');
}
function updateThemeColorMeta() {
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', document.body.classList.contains('dark') ? '#101012' : '#e11d48');
}
updateThemeColorMeta();

/* Handle PWA shortcuts & Web Share Target files (?action=scan|search|shared-file). */
async function handleLaunchActions() {
  const params = new URLSearchParams(location.search);
  const action = params.get('action');
  if (!action) return;
  try { history.replaceState(history.state, '', location.pathname + location.hash); } catch {}
  if (action === 'scan') {
    navigate({ name: 'number', catalogId: null }, { replace: true });
  } else if (action === 'search') {
    navigate({ name: 'list', focusSearch: true }, { replace: true });
  } else if (action === 'shared-file' && typeof caches !== 'undefined') {
    try {
      const box = await caches.open('bonuspoint-share-inbox');
      const res = await box.match('./_shared_file');
      if (res) {
        await box.delete('./_shared_file');
        const fname = decodeURIComponent(res.headers.get('X-Filename') || 'shared');
        const type = res.headers.get('Content-Type') || 'application/octet-stream';
        const file = new File([await res.blob()], fname, { type });
        await handleBatchImportFiles([file]);
      }
    } catch (e) { console.warn('share-target read failed', e); }
  }
}

/* Service worker + lightweight "update available" prompt. */
function showUpdateBanner() {
  if (document.querySelector('.sw-update')) return;
  document.body.append(el('button', { class: 'sw-update', onclick: () => location.reload() },
    ['🔄 Update available — tap to refresh']));
}
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner();
        });
      });
    } catch (e) { console.warn('SW registration failed', e); }
  });
}

history.replaceState({ view: state.view, tab: state.tab }, '');
render();
checkIncomingHash();
handleLaunchActions();
