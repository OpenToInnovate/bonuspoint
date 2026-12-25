/**
 * PWA installation controller for Android (native 1-click beforeinstallprompt),
 * iOS Safari (guided Share -> Add to Home Screen), iOS in-app/non-Safari browsers
 * (Copy Link for Safari), and Desktop (native prompt or QR/address-bar install).
 *
 * Must be imported early (in src/main.js before app boot) so beforeinstallprompt
 * is never missed.
 */

let deferredPrompt = null;
let installed = false;
const listeners = new Set();

function notify() {
  for (const cb of listeners) {
    try { cb({ canInstall: Boolean(deferredPrompt), installed: isAppInstalled() }); } catch {}
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installed = true;
    notify();
  });
}

/** Pure platform detector for install UX & landing routing (easily unit-tested). */
export function detectInstallPlatform(
  ua = (typeof navigator !== 'undefined' ? navigator.userAgent : ''),
  nav = (typeof navigator !== 'undefined' ? navigator : {}),
  win = (typeof window !== 'undefined' ? window : {})
) {
  const s = String(ua || '');
  const isStandalone = Boolean(
    nav?.standalone === true
    || win?.matchMedia?.('(display-mode: standalone)')?.matches
    || win?.matchMedia?.('(display-mode: minimal-ui)')?.matches
  );
  const isIPad = /iPad/i.test(s) || (nav?.platform === 'MacIntel' && Number(nav?.maxTouchPoints) > 1);
  const isIPhone = /iPhone|iPod/i.test(s);
  const isIOS = isIPhone || isIPad;
  const isAndroid = /Android/i.test(s);
  const isInAppBrowser = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Twitter|LinkedInApp|Snapchat/i.test(s);
  const isOtherIOSBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(s);
  const isIOSSafari = isIOS && /Safari/i.test(s) && !isOtherIOSBrowser && !isInAppBrowser;
  const isIOSOtherBrowser = isIOS && !isIOSSafari;
  const isDesktop = !isIOS && !isAndroid;

  return {
    isStandalone,
    isIOS,
    isIPad,
    isIOSSafari,
    isIOSOtherBrowser,
    isAndroid,
    isDesktop,
  };
}

/**
 * Determine whether to show the professional GitHub Pages landing/install page
 * instead of jumping straight into the wallet app.
 */
export function shouldShowLanding(
  loc = (typeof window !== 'undefined' ? window.location : { search: '', hash: '' }),
  nav = (typeof navigator !== 'undefined' ? navigator : {}),
  win = (typeof window !== 'undefined' ? window : {})
) {
  const plat = detectInstallPlatform(nav?.userAgent, nav, win);
  if (plat.isStandalone) return false;
  const params = new URLSearchParams(loc?.search || '');
  if (params.get('app') === '1' || params.has('action')) return false;
  if (String(loc?.hash || '').startsWith('#import=')) return false;
  return true;
}

export function canNativeInstall() {
  return Boolean(deferredPrompt);
}

export function isAppInstalled() {
  return installed || detectInstallPlatform().isStandalone;
}

export function onInstallStateChange(cb) {
  if (typeof cb !== 'function') return () => {};
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export async function promptNativeInstall() {
  if (!deferredPrompt) return { outcome: 'unavailable' };
  const ev = deferredPrompt;
  deferredPrompt = null;
  notify();
  try {
    await ev.prompt();
    const choice = await ev.userChoice;
    if (choice?.outcome === 'accepted') installed = true;
    notify();
    return { outcome: choice?.outcome || 'dismissed' };
  } catch {
    notify();
    return { outcome: 'dismissed' };
  }
}

export function getInstallCtaLabel(platform = detectInstallPlatform()) {
  if (isAppInstalled()) return 'App Installed';
  if (canNativeInstall()) return 'Install App';
  if (platform.isIOS) return platform.isIPad ? 'Add to iPad' : 'Add to iPhone';
  if (platform.isAndroid) return 'Install App';
  return 'Install App';
}

const SHARE_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
const PLUS_BOX_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
const MENU_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="19" r="1.5" fill="currentColor"/></svg>`;
const DOWNLOAD_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;

function cleanInstallUrl() {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${window.location.pathname}`;
}

export function openInstallModal(platform = detectInstallPlatform(), { onToast } = {}) {
  document.querySelector('.install-modal')?.remove();

  const modal = document.createElement('div');
  modal.className = 'install-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('data-testid', 'install-modal');

  const close = () => {
    modal.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('keydown', onKey);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

  const sheet = document.createElement('div');
  sheet.className = 'install-sheet';

  let title = 'Install Bonus Point';
  let subtitle = 'Add Bonus Point directly to your Home Screen — free, full-screen, and 100% offline.';
  let bodyHtml = '';
  let showCopyBtn = false;

  if (platform.isIOSSafari) {
    title = platform.isIPad ? 'Add to iPad Home Screen' : 'Add to iPhone Home Screen';
    subtitle = 'Install the full standalone offline app in 3 quick taps inside Safari.';
    bodyHtml = `
      <ol class="install-steps">
        <li>
          <span class="install-step-num">1</span>
          <span class="install-step-ico">${SHARE_SVG}</span>
          <div><strong>Tap Share</strong> in Safari’s toolbar (the square with an arrow pointing up).</div>
        </li>
        <li>
          <span class="install-step-num">2</span>
          <span class="install-step-ico">${PLUS_BOX_SVG}</span>
          <div>Scroll down and tap <strong>Add to Home Screen</strong>.</div>
        </li>
        <li>
          <span class="install-step-num">3</span>
          <span class="install-step-ico">✓</span>
          <div>Tap <strong>Add</strong> in the top-right corner. Bonus Point appears right on your Home Screen!</div>
        </li>
      </ol>
      <p class="install-note">Works 100% offline with camera scanning and zero unsigned-profile warnings.</p>
    `;
  } else if (platform.isIOSOtherBrowser) {
    title = 'Open in Safari to Install';
    subtitle = 'Apple requires Safari to add standalone offline apps to your iPhone or iPad Home Screen.';
    showCopyBtn = true;
    bodyHtml = `
      <ol class="install-steps">
        <li>
          <span class="install-step-num">1</span>
          <span class="install-step-ico">${SHARE_SVG}</span>
          <div>Copy the link below and open it in <strong>Safari</strong>.</div>
        </li>
        <li>
          <span class="install-step-num">2</span>
          <span class="install-step-ico">${PLUS_BOX_SVG}</span>
          <div>In Safari, tap <strong>Share → Add to Home Screen → Add</strong>.</div>
        </li>
      </ol>
    `;
  } else if (platform.isAndroid) {
    title = 'Install on Android';
    subtitle = 'Add Bonus Point to your home screen for one-tap offline checkout.';
    bodyHtml = `
      <ol class="install-steps">
        <li>
          <span class="install-step-num">1</span>
          <span class="install-step-ico">${MENU_SVG}</span>
          <div>Tap your browser menu (<strong>⋮</strong>) in the top-right corner.</div>
        </li>
        <li>
          <span class="install-step-num">2</span>
          <span class="install-step-ico">${DOWNLOAD_SVG}</span>
          <div>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>) and confirm.</div>
        </li>
      </ol>
      <p class="install-note">For instant 1-tap install, open this page in Chrome, Edge, or Samsung Internet.</p>
    `;
  } else {
    title = 'Install Bonus Point';
    subtitle = 'Install on your computer or scan the QR code on this page with your phone.';
    showCopyBtn = true;
    bodyHtml = `
      <ol class="install-steps">
        <li>
          <span class="install-step-num">1</span>
          <span class="install-step-ico">${DOWNLOAD_SVG}</span>
          <div>On <strong>Chrome or Edge</strong>, click the install icon in the right side of the address bar.</div>
        </li>
        <li>
          <span class="install-step-num">2</span>
          <span class="install-step-ico">${SHARE_SVG}</span>
          <div>On <strong>iPhone or Android</strong>, scan the QR code on this page with your camera to install straight to your Home Screen.</div>
        </li>
      </ol>
    `;
  }

  sheet.innerHTML = `
    <div class="install-sheet-head">
      <div class="install-sheet-brand">
        <img src="icons/icon-192.png" alt="Bonus Point" width="44" height="44" />
        <div>
          <h2>${title}</h2>
          <p>${subtitle}</p>
        </div>
      </div>
      <button type="button" class="install-close-btn" aria-label="Close install instructions" data-testid="install-modal-close">✕</button>
    </div>
    ${bodyHtml}
    <div class="install-sheet-actions"></div>
  `;

  sheet.querySelector('[data-testid="install-modal-close"]')?.addEventListener('click', close);
  const actions = sheet.querySelector('.install-sheet-actions');

  if (showCopyBtn) {
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'lp-btn lp-btn-primary';
    copyBtn.setAttribute('data-testid', 'install-copy-link');
    copyBtn.textContent = platform.isIOSOtherBrowser ? 'Copy Link for Safari' : 'Copy Install Link';
    copyBtn.addEventListener('click', async () => {
      const url = cleanInstallUrl();
      try {
        await navigator.clipboard?.writeText(url);
        copyBtn.textContent = '✓ Link Copied';
        onToast?.('Link copied — paste in Safari');
      } catch {
        onToast?.(url);
      }
    });
    actions.append(copyBtn);
  }

  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.className = showCopyBtn ? 'lp-btn lp-btn-secondary' : 'lp-btn lp-btn-primary';
  doneBtn.textContent = 'Got it';
  doneBtn.addEventListener('click', close);
  actions.append(doneBtn);

  modal.append(sheet);
  document.body.append(modal);
}

/**
 * Primary install action:
 * - On Android / Desktop Chrome / Edge where beforeinstallprompt is available:
 *   triggers the native 1-click OS install dialog immediately!
 * - On iOS or browsers without native prompt: opens the tailored install sheet.
 */
export async function triggerInstall({ onToast, forceGuide } = {}) {
  const platform = detectInstallPlatform();
  if (!forceGuide && isAppInstalled()) {
    onToast?.('Bonus Point is already installed on this device');
    return { outcome: 'installed' };
  }
  if (!forceGuide && canNativeInstall()) {
    const res = await promptNativeInstall();
    if (res.outcome === 'accepted') onToast?.('Installing Bonus Point to your Home Screen!');
    return res;
  }
  if (forceGuide === 'ios') {
    openInstallModal({ ...platform, isIOS: true, isIOSSafari: !platform.isIOSOtherBrowser, isAndroid: false, isDesktop: false }, { onToast });
    return { outcome: 'guide' };
  }
  if (forceGuide === 'android') {
    openInstallModal({ ...platform, isIOS: false, isIOSSafari: false, isIOSOtherBrowser: false, isAndroid: true, isDesktop: false }, { onToast });
    return { outcome: 'guide' };
  }
  openInstallModal(platform, { onToast });
  return { outcome: 'guide' };
}
