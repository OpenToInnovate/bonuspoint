/**
 * Studio-grade icon generator for Bonus Point.
 * Uses 4x supersampled anti-aliased signed-distance-field (SDF) rendering
 * with pure Node zlib PNG encoding (zero native dependencies).
 * Run: node scripts/gen-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

function crc32(buf) {
  let c;
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rowBytes = size * 4;
  const raw = Buffer.alloc(size * (rowBytes + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (rowBytes + 1)] = 0; // filter None
    Buffer.from(rgba.buffer, y * rowBytes, rowBytes).copy(raw, y * (rowBytes + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Signed distance to rounded rectangle centered at (cx, cy) with half-size (hw, hh) and radius r.
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

// Signed distance to a regular 5-pointed star centered at (0, 0), outer radius r, inner ratio rf.
function sdStar5(px, py, r, rf = 0.45) {
  const k1x = 0.809016994375; // cos(pi/5)
  const k1y = -0.587785252292; // -sin(pi/5)
  const k2x = -k1x;
  const k2y = k1y;
  let x = Math.abs(px);
  let y = py;
  const d1 = 2 * Math.max(k1x * x + k1y * y, 0);
  x -= d1 * k1x;
  y -= d1 * k1y;
  const d2 = 2 * Math.max(k2x * x + k2y * y, 0);
  x -= d2 * k2x;
  y -= d2 * k2y;
  x = Math.abs(x);
  y -= r;
  const bax = rf * -k1y;
  const bay = rf * k1x - 1;
  const h = clamp((x * bax + y * bay) / (bax * bax + bay * bay), 0, r);
  return Math.hypot(x - bax * h, y - bay * h) * Math.sign(y * bax - x * bay);
}

// Alpha-blend source RGBA [0..1] over destination RGBA [0..1].
function over(dst, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  dst[0] = (sr * sa + dst[0] * da * (1 - sa)) / outA;
  dst[1] = (sg * sa + dst[1] * da * (1 - sa)) / outA;
  dst[2] = (sb * sa + dst[2] * da * (1 - sa)) / outA;
  dst[3] = outA;
}

// Rotate point (x, y) around (cx, cy) by -angle for sampling rotated shapes.
function rot(x, y, cx, cy, angleRad) {
  const dx = x - cx;
  const dy = y - cy;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [dx * c + dy * s, -dx * s + dy * c];
}

// Normalized barcode stripe intervals (x start, width) across [-1, 1].
const STRIPES = [
  [-0.78, 0.09], [-0.62, 0.05], [-0.51, 0.11], [-0.33, 0.05],
  [-0.22, 0.08], [-0.07, 0.12], [0.12, 0.05], [0.23, 0.10],
  [0.40, 0.06], [0.52, 0.09], [0.68, 0.08],
];

function sampleIcon(u, v, { rounded, emblemScale }) {
  const dst = [0, 0, 0, 0];

  // Background mask (squircle for standard icons, full-bleed opaque for iOS / maskable).
  let bgAlpha = 1;
  if (rounded) {
    const dBg = sdRoundRect(u, v, 0.5, 0.5, 0.495, 0.495, 0.225);
    bgAlpha = 1 - smoothstep(-0.004, 0.004, dBg);
  }
  if (bgAlpha <= 0) return dst;

  // Rich rose diagonal gradient: #fb7185 -> #e11d48 -> #be123c
  const gt = clamp(u * 0.42 + v * 0.68 - 0.05, 0, 1);
  let r, g, b;
  if (gt < 0.48) {
    const t = gt / 0.48;
    r = lerp(251, 225, t) / 255;
    g = lerp(113, 29, t) / 255;
    b = lerp(133, 72, t) / 255;
  } else {
    const t = (gt - 0.48) / 0.52;
    r = lerp(225, 190, t) / 255;
    g = lerp(29, 18, t) / 255;
    b = lerp(72, 60, t) / 255;
  }

  // Subtle top-left radial glow for depth.
  const glow = Math.exp(-((u - 0.26) ** 2 + (v - 0.2) ** 2) / 0.22) * 0.14;
  r = clamp(r + glow, 0, 1);
  g = clamp(g + glow * 0.72, 0, 1);
  b = clamp(b + glow * 0.78, 0, 1);

  dst[0] = r;
  dst[1] = g;
  dst[2] = b;
  dst[3] = bgAlpha;

  // Map into emblem coordinates centered at (0.5, 0.5).
  const ex = (u - 0.5) / emblemScale + 0.5;
  const ey = (v - 0.5) / emblemScale + 0.5;

  // 1. Back card (tilted slightly, translucent white for layered wallet look).
  const [bx, by] = rot(ex, ey, 0.49, 0.46, -0.15);
  const dBack = sdRoundRect(bx, by, 0, 0, 0.30, 0.195, 0.052);
  const backAlpha = (1 - smoothstep(-0.005, 0.005, dBack)) * 0.34;
  over(dst, 1, 1, 1, backAlpha * bgAlpha);

  // 2. Front card drop shadow.
  const dShadow = sdRoundRect(ex, ey - 0.022, 0.49, 0.54, 0.315, 0.21, 0.058);
  const shadowAlpha = (1 - smoothstep(-0.015, 0.048, dShadow)) * 0.28;
  over(dst, 0.22, 0.01, 0.06, shadowAlpha * bgAlpha);

  // 3. Crisp white front loyalty card.
  const dCard = sdRoundRect(ex, ey, 0.49, 0.535, 0.31, 0.205, 0.054);
  const cardAlpha = 1 - smoothstep(-0.004, 0.004, dCard);
  if (cardAlpha > 0) {
    // Subtle top-to-bottom off-white sheen (#ffffff -> #f4f4f6).
    const ct = clamp((ey - 0.33) / 0.41, 0, 1);
    const cr = lerp(1.0, 0.96, ct);
    const cg = lerp(1.0, 0.96, ct);
    const cb = lerp(1.0, 0.97, ct);
    over(dst, cr, cg, cb, cardAlpha * bgAlpha);

    // Subtle rose accent header line across top of card.
    const dHeader = sdRoundRect(ex, ey, 0.49, 0.40, 0.235, 0.018, 0.012);
    const hdrAlpha = (1 - smoothstep(-0.004, 0.004, dHeader)) * cardAlpha;
    over(dst, 0.88, 0.11, 0.28, hdrAlpha * bgAlpha * 0.9);

    // Crisp dark barcode stripes on the card face.
    const barCenterY = 0.565;
    const barHalfH = 0.095;
    if (ey > barCenterY - barHalfH - 0.01 && ey < barCenterY + barHalfH + 0.01) {
      for (const [sx, sw] of STRIPES) {
        const cx = 0.49 + (sx + sw * 0.5) * 0.295;
        const hw = sw * 0.5 * 0.295;
        const dBar = sdRoundRect(ex, ey, cx, barCenterY, hw, barHalfH, Math.min(hw, 0.006));
        const barAlpha = (1 - smoothstep(-0.003, 0.003, dBar)) * cardAlpha;
        over(dst, 0.094, 0.094, 0.106, barAlpha * bgAlpha);
      }
    }
  }

  // 4. Gold "bonus point" star badge on top-right corner of the card.
  const scx = 0.755;
  const scy = 0.355;
  const dBadgeShadow = Math.hypot(ex - scx, ey - (scy + 0.018)) - 0.142;
  over(dst, 0.25, 0.02, 0.06, (1 - smoothstep(-0.012, 0.036, dBadgeShadow)) * 0.30 * bgAlpha);

  const dBadgeRing = Math.hypot(ex - scx, ey - scy) - 0.142;
  const ringAlpha = 1 - smoothstep(-0.004, 0.004, dBadgeRing);
  over(dst, 1, 1, 1, ringAlpha * bgAlpha);

  const dBadge = Math.hypot(ex - scx, ey - scy) - 0.120;
  const badgeAlpha = 1 - smoothstep(-0.004, 0.004, dBadge);
  if (badgeAlpha > 0) {
    const bt = clamp((ey - (scy - 0.12)) / 0.24, 0, 1);
    const br = lerp(0.996, 0.961, bt);
    const bgc = lerp(0.84, 0.62, bt);
    const bb = lerp(0.20, 0.04, bt);
    over(dst, br, bgc, bb, badgeAlpha * bgAlpha);

    // Crisp white 5-point star centered inside gold badge.
    const dStar = sdStar5(ex - scx, -(ey - scy) + 0.004, 0.072, 0.44);
    const starAlpha = 1 - smoothstep(-0.004, 0.004, dStar);
    over(dst, 1, 1, 1, starAlpha * badgeAlpha * bgAlpha);
  }

  return dst;
}

function renderIcon(size, opts) {
  const ss = size <= 192 ? 4 : 2;
  const out = new Uint8Array(size * size * 4);
  const inv = 1 / (ss * ss);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const px = sampleIcon(u, v, opts);
          r += px[0] * px[3];
          g += px[1] * px[3];
          b += px[2] * px[3];
          a += px[3];
        }
      }
      const avgA = a * inv;
      const i = (y * size + x) * 4;
      if (avgA > 0) {
        out[i] = Math.round(clamp((r / a) * 255, 0, 255));
        out[i + 1] = Math.round(clamp((g / a) * 255, 0, 255));
        out[i + 2] = Math.round(clamp((b / a) * 255, 0, 255));
        out[i + 3] = Math.round(clamp(avgA * 255, 0, 255));
      }
    }
  }
  return encodePng(size, out);
}

mkdirSync('public/icons', { recursive: true });
const specs = [
  ['public/icons/icon-512.png', 512, { rounded: true, emblemScale: 1.0 }],
  ['public/icons/icon-192.png', 192, { rounded: true, emblemScale: 1.0 }],
  ['public/icons/apple-touch-icon.png', 180, { rounded: false, emblemScale: 0.92 }],
  ['public/icons/icon-maskable-512.png', 512, { rounded: false, emblemScale: 0.78 }],
  ['public/icons/icon-maskable-192.png', 192, { rounded: false, emblemScale: 0.78 }],
];

for (const [path, size, opts] of specs) {
  writeFileSync(path, renderIcon(size, opts));
  console.log(`wrote ${path} (${size}x${size})`);
}
