/**
 * Professional GitHub Pages landing & install page for Bonus Point.
 * Lets Android users install with 1 click + OS approval, guides iOS users
 * through Safari Home Screen install, and gives desktop visitors a live QR
 * code to scan onto their phone — while reusing real bundled SVG brand logos
 * and bwip-js code rendering.
 */
import { CATALOG } from './catalog.js';
import { logoSrc } from './logos.js';
import { renderCode } from './barcode.js';
import {
  canNativeInstall,
  detectInstallPlatform,
  getInstallCtaLabel,
  isAppInstalled,
  onInstallStateChange,
  triggerInstall,
} from './install.js';
import './landing.css';

const MOCK_TILES = ['tesco', 'boots', 'costco', 'ikea', 'starbucks-uk', 'lidl-gb'];
const BRAND_STRIP = [
  'tesco', 'sainsburys', 'boots', 'costco', 'ikea', 'lidl-gb',
  'starbucks', 'target', 'sephora', 'uniqlo', 'nandos', 'muji',
];

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null) node.append(c);
  return node;
}

function brandEntry(id) {
  return CATALOG.find((c) => c.id === id) || null;
}

function renderBrandTile(id, cls = 'lp-mock-tile') {
  const entry = brandEntry(id);
  const src = entry ? logoSrc(entry.id, entry.ink) : null;
  if (!entry || !src) return null;
  const light = String(entry.color || '').toLowerCase() === '#ffffff';
  return el('div', {
    class: `${cls}${light ? ' is-light' : ''}`,
    style: `background:${entry.color || '#52525b'}`,
    title: entry.name,
  }, [el('img', { src, alt: entry.name, draggable: 'false' })]);
}

const ICON_DOWNLOAD = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
const ICON_SHARE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
const ICON_CHECK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;

const FEATURES = [
  {
    ico: '⚡',
    title: '100% Offline at Checkout',
    desc: 'Every card, barcode, logo, and cached store location lives locally in IndexedDB. Instant scanning with zero signal at the till.',
  },
  {
    ico: '📐',
    title: 'Crisp Barcodes, Exact Ratios',
    desc: '14 formats — QR, Aztec, Data Matrix, PDF417, Code 128, EAN, UPC, Code 39 & more — never squished, with tap-to-enlarge bright mode.',
  },
  {
    ico: '✨',
    title: 'Magic Shop Logos',
    desc: '103+ built-in vector brand marks plus automatic online logo lookup that saves images locally for crisp offline tiles.',
  },
  {
    ico: '📍',
    title: 'Automatic Store Locations',
    desc: 'Nearby branches load from OpenStreetMap and cache on your device so the right card surfaces when you walk in.',
  },
  {
    ico: '🎁',
    title: 'Vouchers & Gift Cards',
    desc: 'Track remaining credit, security PINs, and expiry dates — tucked neatly away unless a card is marked as a voucher.',
  },
  {
    ico: '🔒',
    title: 'Private, Open & Portable',
    desc: 'No accounts, no ads, no tracking. Import Apple Wallet .pkpass files, CSVs, or AES-GCM encrypted backups anytime.',
  },
];

export function renderLanding(host, { onLaunchApp, cardCount = 0, onToast } = {}) {
  const cleanUrl = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : 'https://opentoinnovate.github.io/bonuspoint/';

  const platform = detectInstallPlatform();
  const installBtnIcon = el('span', { class: 'lp-btn-ico', html: platform.isIOS ? ICON_SHARE : ICON_DOWNLOAD });
  const installBtnText = el('span', {}, [getInstallCtaLabel(platform)]);
  const installBtn = el('button', {
    type: 'button',
    class: 'lp-btn lp-btn-primary lp-btn-lg',
    'data-testid': 'landing-install-btn',
    onclick: () => triggerInstall({ onToast }),
  }, [installBtnIcon, installBtnText]);

  const statusNote = el('div', { class: 'lp-install-status', 'data-testid': 'landing-install-status' });
  const syncInstallUI = () => {
    const p = detectInstallPlatform();
    installBtnText.textContent = getInstallCtaLabel(p);
    installBtnIcon.innerHTML = isAppInstalled() ? ICON_CHECK : (canNativeInstall() || !p.isIOS ? ICON_DOWNLOAD : ICON_SHARE);
    if (isAppInstalled()) {
      statusNote.innerHTML = `${ICON_CHECK} <span>Installed on this device — launch anytime from your Home Screen.</span>`;
    } else if (canNativeInstall()) {
      statusNote.innerHTML = `${ICON_CHECK} <span>Ready for 1-click install on this device · Free &amp; no App Store needed.</span>`;
    } else if (p.isIOS) {
      statusNote.textContent = p.isIOSOtherBrowser
        ? 'Open in Safari to add the standalone offline app to your Home Screen.'
        : 'Tap "Add to iPhone" for 3-tap Safari Home Screen setup · Zero warnings.';
    } else {
      statusNote.textContent = 'Works on iPhone, iPad, Android & Desktop · Free, offline-first PWA.';
    }
  };
  syncInstallUI();
  const unsubInstall = onInstallStateChange(syncInstallUI);

  const openLabel = cardCount > 0 ? `Open My Wallet (${cardCount}) →` : 'Launch Web App →';

  /* Interactive phone mockup */
  let mockTab = 'wallet';
  const mockScreen = el('div', { class: 'lp-phone-screen' });
  const tabBtns = [];

  const drawMock = () => {
    mockScreen.innerHTML = '';
    mockScreen.className = `lp-phone-screen mode-${mockTab}`;
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === mockTab));

    if (mockTab === 'wallet') {
      mockScreen.append(
        el('div', { class: 'lp-mock-top' }, ['Loyalty Cards']),
        el('div', { class: 'lp-mock-search' }, ['Search cards']),
        el('div', { class: 'lp-mock-grid' }, MOCK_TILES.map((id) => renderBrandTile(id)).filter(Boolean)),
      );
    } else if (mockTab === 'checkout') {
      const tesco = brandEntry('tesco');
      const qrCanvas = el('canvas', { class: 'lp-mock-qr' });
      mockScreen.append(
        el('div', { class: 'lp-mock-top dark' }, ['← Tesco Clubcard', el('span', { class: 'lp-mock-star' }, ['★'])]),
        el('div', { class: 'lp-mock-card-face' }, [
          el('div', { class: 'lp-mock-face-head' }, [
            tesco ? el('img', { src: logoSrc(tesco.id, tesco.ink), alt: 'Tesco', class: 'lp-mock-head-logo' }) : null,
            el('span', {}, ['Tesco Clubcard']),
          ]),
          el('div', { class: 'lp-mock-face-body' }, [
            qrCanvas,
            el('div', { class: 'lp-mock-tap' }, ['Tap code to enlarge']),
          ]),
        ]),
        el('div', { class: 'lp-mock-manage' }, [
          el('div', {}, ['✏️  Edit card', el('span', {}, ['›'])]),
          el('div', {}, ['📍  Store locations', el('span', {}, ['›'])]),
          el('div', { class: 'danger' }, ['🗑️  Delete card', el('span', {}, ['›'])]),
        ]),
      );
      renderCode(qrCanvas, 'aztec', 'https://bonuspoint.app/demo/6340040123456789', { scale: 3 });
    } else {
      mockScreen.append(
        el('div', { class: 'lp-mock-top' }, ['← Store locations']),
        el('div', { class: 'lp-mock-nearby-pill' }, ['📍 Nearby: Boots Advantage (85 m) — Tap to open']),
        el('div', { class: 'lp-mock-loc-card' }, [
          el('strong', {}, ['Boots — Holborn']),
          el('span', {}, ['122 Holborn, London · 85 m']),
        ]),
        el('div', { class: 'lp-mock-loc-card' }, [
          el('strong', {}, ['Boots — Cannon Street']),
          el('span', {}, ['80 Cannon St, London · 1.2 km']),
        ]),
        el('div', { class: 'lp-mock-loc-card' }, [
          el('strong', {}, ['Boots — King’s Cross']),
          el('span', {}, ['Pancras Rd, London · 1.9 km']),
        ]),
      );
    }
  };

  for (const [id, label] of [['wallet', 'Wallet'], ['checkout', 'Checkout'], ['nearby', 'Nearby']]) {
    const b = el('button', {
      type: 'button',
      class: 'lp-mock-tab',
      'data-tab': id,
      onclick: () => { mockTab = id; drawMock(); },
    }, [label]);
    tabBtns.push(b);
  }
  drawMock();

  /* Desktop QR install card */
  const phoneQrCanvas = el('canvas', { class: 'lp-qr-canvas', 'data-testid': 'landing-qr-canvas', 'aria-label': 'QR code to install Bonus Point on phone' });
  renderCode(phoneQrCanvas, 'qr', cleanUrl, { scale: 4 });

  /* Header */
  const header = el('header', { class: 'lp-header' }, [
    el('div', { class: 'lp-container lp-header-inner' }, [
      el('a', { class: 'lp-brand', href: '#top' }, [
        el('img', { src: 'icons/icon-192.png', alt: 'Bonus Point icon', width: 36, height: 36 }),
        el('span', {}, ['Bonus Point']),
      ]),
      el('nav', { class: 'lp-nav', 'aria-label': 'Primary' }, [
        el('a', { href: '#features', class: 'lp-nav-link' }, ['Features']),
        el('a', { href: '#install', class: 'lp-nav-link' }, ['Install']),
        el('button', {
          type: 'button',
          class: 'lp-btn lp-btn-sm lp-btn-dark',
          'data-testid': 'landing-nav-open',
          onclick: onLaunchApp,
        }, ['Open App']),
      ]),
    ]),
  ]);

  /* Hero */
  const hero = el('section', { class: 'lp-hero', id: 'top' }, [
    el('div', { class: 'lp-container lp-hero-grid' }, [
      el('div', { class: 'lp-hero-copy' }, [
        el('div', { class: 'lp-eyebrow' }, [
          el('span', { class: 'lp-dot' }),
          'Offline-First · Zero Ads · Free & Open Source',
        ]),
        el('h1', { class: 'lp-title' }, ['Every loyalty card, one tap at the till.']),
        el('p', { class: 'lp-lead' }, [
          'Install Bonus Point straight to your iPhone or Android Home Screen in seconds. Scan any barcode or QR code once, get automatic brand logos and nearby stores, and check out anywhere — even with zero signal.',
        ]),
        el('div', { class: 'lp-cta-row' }, [
          installBtn,
          el('button', {
            type: 'button',
            class: 'lp-btn lp-btn-secondary lp-btn-lg',
            'data-testid': 'landing-open-btn',
            onclick: onLaunchApp,
          }, [openLabel]),
        ]),
        statusNote,
        el('div', { class: 'lp-qr-card', 'data-testid': 'landing-qr-card' }, [
          el('div', { class: 'lp-qr-box' }, [phoneQrCanvas]),
          el('div', { class: 'lp-qr-copy' }, [
            el('strong', {}, ['Installing on your phone?']),
            el('span', {}, ['Point your iPhone or Android camera at this QR code to open & add Bonus Point straight to your Home Screen.']),
          ]),
        ]),
      ]),
      el('div', { class: 'lp-hero-visual' }, [
        el('div', { class: 'lp-phone' }, [
          el('div', { class: 'lp-phone-notch', 'aria-hidden': 'true' }),
          mockScreen,
        ]),
        el('div', { class: 'lp-mock-switcher', role: 'tablist', 'aria-label': 'App preview' }, tabBtns),
      ]),
    ]),
  ]);

  /* Brand strip */
  const brands = el('section', { class: 'lp-brands' }, [
    el('div', { class: 'lp-container' }, [
      el('p', { class: 'lp-brands-label' }, ['103+ built-in brands worldwide — plus automatic logo lookup for any local shop']),
      el('div', { class: 'lp-brand-grid' }, BRAND_STRIP.map((id) => renderBrandTile(id, 'lp-brand-chip')).filter(Boolean)),
    ]),
  ]);

  /* Features */
  const features = el('section', { class: 'lp-section', id: 'features' }, [
    el('div', { class: 'lp-container' }, [
      el('div', { class: 'lp-section-head' }, [
        el('span', { class: 'lp-kicker' }, ['Designed for checkout']),
        el('h2', {}, ['Simple, fast, and built to work offline.']),
        el('p', {}, ['Everything you actually need at the till — without ads, bloat, or accounts tracking what you buy.']),
      ]),
      el('div', { class: 'lp-feature-grid' }, FEATURES.map((f) => el('article', { class: 'lp-feature-card' }, [
        el('div', { class: 'lp-feature-ico', 'aria-hidden': 'true' }, [f.ico]),
        el('h3', {}, [f.title]),
        el('p', {}, [f.desc]),
      ]))),
    ]),
  ]);

  /* Install guide cards */
  const installSection = el('section', { class: 'lp-section lp-install-section', id: 'install' }, [
    el('div', { class: 'lp-container' }, [
      el('div', { class: 'lp-section-head' }, [
        el('span', { class: 'lp-kicker' }, ['Install on any device']),
        el('h2', {}, ['Straight to your Home Screen. No App Store required.']),
        el('p', {}, ['Bonus Point is a standards-compliant Progressive Web App served over HTTPS — fast, tiny, and permanently offline after first load.']),
      ]),
      el('div', { class: 'lp-platform-grid' }, [
        el('div', { class: 'lp-platform-card' }, [
          el('div', { class: 'lp-platform-badge android' }, ['Android · Chrome / Edge / Samsung']),
          el('h3', {}, ['One-Click Install']),
          el('p', {}, ['Tap Install below, then approve the browser prompt. Bonus Point installs directly onto your Android Home Screen and app drawer with full offline support.']),
          el('ul', { class: 'lp-check-list' }, [
            el('li', { html: `${ICON_CHECK} <span>Single tap + OS approval</span>` }),
            el('li', { html: `${ICON_CHECK} <span>Fullscreen app icon with adaptive mask</span>` }),
            el('li', { html: `${ICON_CHECK} <span>Automatic silent updates</span>` }),
          ]),
          el('button', {
            type: 'button',
            class: 'lp-btn lp-btn-primary',
            onclick: () => triggerInstall({ onToast, forceGuide: canNativeInstall() ? undefined : 'android' }),
          }, [el('span', { class: 'lp-btn-ico', html: ICON_DOWNLOAD }), 'Install on Android']),
        ]),
        el('div', { class: 'lp-platform-card' }, [
          el('div', { class: 'lp-platform-badge ios' }, ['iPhone & iPad · Safari']),
          el('h3', {}, ['Add to Home Screen']),
          el('p', {}, ['Open this link in Safari, tap Share, and choose Add to Home Screen. It launches full-screen like a native app with zero unsigned-profile warnings.']),
          el('ul', { class: 'lp-check-list' }, [
            el('li', { html: `${ICON_CHECK} <span>3 taps in Safari — no TestFlight or sideloading</span>` }),
            el('li', { html: `${ICON_CHECK} <span>Offline barcode scanning &amp; camera support</span>` }),
            el('li', { html: `${ICON_CHECK} <span>Crisp native Apple Touch icon</span>` }),
          ]),
          el('button', {
            type: 'button',
            class: 'lp-btn lp-btn-dark',
            onclick: () => triggerInstall({ onToast, forceGuide: 'ios' }),
          }, [el('span', { class: 'lp-btn-ico', html: ICON_SHARE }), 'View iOS Install Steps']),
        ]),
      ]),
    ]),
  ]);

  /* Footer */
  const footer = el('footer', { class: 'lp-footer' }, [
    el('div', { class: 'lp-container lp-footer-inner' }, [
      el('div', { class: 'lp-footer-brand' }, [
        el('img', { src: 'icons/icon-192.png', alt: '', width: 28, height: 28 }),
        el('span', {}, [`Bonus Point v${__APP_VERSION__} · MIT License`]),
      ]),
      el('div', { class: 'lp-footer-links' }, [
        el('button', { type: 'button', class: 'lp-footer-link', onclick: onLaunchApp }, ['Launch App']),
        el('a', {
          href: 'https://github.com/OpenToInnovate/bonuspoint',
          target: '_blank',
          rel: 'noopener noreferrer',
          class: 'lp-footer-link',
        }, ['GitHub']),
      ]),
    ]),
    el('div', { class: 'lp-container lp-footer-note' }, [
      'No accounts. No ads. No tracking. Your cards stay on your device.',
    ]),
  ]);

  host.append(el('div', { class: 'lp-page' }, [header, hero, brands, features, installSection, footer]));

  return () => {
    unsubInstall();
  };
}
