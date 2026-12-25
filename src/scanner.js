/**
 * Camera & image scanning via barcode-detector (ZXing-C++ WASM, bundled locally,
 * zero network requests). Supported symbologies: EAN-13/8, UPC-A/E, Code 128,
 * Code 39, Code 93, ITF, Codabar, QR, Aztec, Data Matrix, PDF417.
 * startScan(video, onResult, onError) -> stop function.
 */
import { BarcodeDetector as ZXingBarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { compressUpce, gs1CheckValid } from './barcode.js';

// Point zxing-wasm to the bundled local .wasm asset so scanning works 100% offline.
if (typeof window !== 'undefined' && typeof zxingWasmUrl === 'string' && zxingWasmUrl) {
  prepareZXingModule({
    overrides: {
      locateFile: (path) => (path.endsWith('.wasm') ? zxingWasmUrl : path),
    },
  });
}

const DETECTOR_FORMATS = [
  'aztec',
  'code_128',
  'code_39',
  'code_93',
  'codabar',
  'data_matrix',
  'ean_13',
  'ean_8',
  'itf',
  'pdf417',
  'qr_code',
  'upc_a',
  'upc_e',
];

// Legacy @zxing/library numeric BarcodeFormat enum values mapped to W3C names.
const NUMERIC_FORMAT = {
  '0': 'aztec',
  '1': 'codabar',
  '2': 'code_39',
  '3': 'code_93',
  '4': 'code_128',
  '5': 'data_matrix',
  '6': 'ean_8',
  '7': 'ean_13',
  '8': 'itf',
  '10': 'pdf417',
  '11': 'qr_code',
  '14': 'upc_a',
  '15': 'upc_e',
};

export function nativeDetectorSupported() {
  return typeof window !== 'undefined' && 'BarcodeDetector' in window;
}

/**
 * Map a raw scan symbology (W3C, ZXing-C++, Catima, or legacy numeric enum) to our
 * card storage: `format` (internal/bwip name) and `displayFormat` ('qr' | 'aztec' |
 * 'datamatrix' | 'pdf417' | 'barcode') so the rendered code matches what was scanned.
 */
export function mapScanFormat(rawFormat) {
  const s = String(rawFormat ?? '').trim();
  const f = (NUMERIC_FORMAT[s] || s).toLowerCase().replace(/[\s-]+/g, '_');
  if (f === 'qr_code' || f === 'qrcode' || f === 'qr') {
    return { format: 'QR', displayFormat: 'qr' };
  }
  if (f === 'aztec' || f === 'aztec_code') {
    return { format: 'AZTEC', displayFormat: 'aztec' };
  }
  if (f === 'data_matrix' || f === 'datamatrix') {
    return { format: 'DATA_MATRIX', displayFormat: 'datamatrix' };
  }
  if (f === 'pdf417' || f === 'pdf_417' || f === 'compact_pdf417' || f === 'micro_pdf417') {
    return { format: 'PDF417', displayFormat: 'pdf417' };
  }
  const map = {
    ean_13: 'EAN13', ean13: 'EAN13',
    ean_8: 'EAN8', ean8: 'EAN8',
    upc_a: 'UPC', upca: 'UPC',
    upc_e: 'UPCE', upce: 'UPCE',
    code_128: 'CODE128', code128: 'CODE128',
    code_39: 'CODE39', code39: 'CODE39', code_39_standard: 'CODE39', code_39_extended: 'CODE39',
    code_93: 'CODE93', code93: 'CODE93',
    itf: 'ITF', interleaved_2_of_5: 'ITF',
    itf_14: 'ITF14', itf14: 'ITF14',
    codabar: 'CODABAR',
  };
  return { format: map[f] || 'CODE128', displayFormat: 'barcode' };
}

/** Normalize decoded payload to match the exact digits printed on the physical card
 *  (e.g. ZXing expands UPC-A to 13 digits starting with 0 and UPC-E to 12/13 digits). */
export function normalizeScannedValue(mappedFormat, text) {
  const s = String(text ?? '');
  if (mappedFormat === 'UPC' && /^\d{13}$/.test(s) && s.startsWith('0') && gs1CheckValid(s)) {
    return s.slice(1);
  }
  if (mappedFormat === 'UPCE' && /^\d{12,13}$/.test(s)) {
    return compressUpce(s);
  }
  return s;
}

let sharedDetector = null;
function getZXingDetector() {
  if (!sharedDetector) {
    sharedDetector = new ZXingBarcodeDetector({ formats: DETECTOR_FORMATS });
  }
  return sharedDetector;
}

function drawCanvas(source, width, height, rotateDeg = 0) {
  const canvas = document.createElement('canvas');
  const rad = (rotateDeg * Math.PI) / 180;
  const swap = rotateDeg === 90 || rotateDeg === 270;
  canvas.width = swap ? height : width;
  canvas.height = swap ? width : height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.translate(canvas.width / 2, canvas.height / 2);
  if (rad) ctx.rotate(rad);
  ctx.drawImage(source, -width / 2, -height / 2, width, height);
  return canvas;
}

async function loadImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try { return { source: await createImageBitmap(file), close: (s) => s.close?.() }; } catch (_) {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    return {
      source: img,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function pickHit(codes, sourceLabel) {
  if (!codes || !codes.length) return null;
  const best = codes[0];
  const mapped = mapScanFormat(best.format);
  return {
    text: normalizeScannedValue(mapped.format, best.rawValue),
    format: best.format,
    source: sourceLabel,
  };
}

/** Decode a barcode/QR/2D code from an image File (upload or clipboard paste).
 *  Uses ZXing-C++ WASM first (full 13-format coverage, inverted codes), trying
 *  original, 2× upscale, and 90° rotated frames, then native BarcodeDetector fallback. */
export async function decodeImageFile(file) {
  const { source, close } = await loadImageSource(file);
  try {
    const w = source.width || source.naturalWidth || 0;
    const h = source.height || source.naturalHeight || 0;
    const attempts = [source];
    if (w && h) {
      attempts.push(drawCanvas(source, w, h, 0));
      if (Math.max(w, h) < 1600) attempts.push(drawCanvas(source, w * 2, h * 2, 0));
      attempts.push(drawCanvas(source, w, h, 90));
    }

    const zxingDet = getZXingDetector();
    for (const target of attempts) {
      try {
        const hit = pickHit(await zxingDet.detect(target), 'zxing-wasm');
        if (hit) return hit;
      } catch (_) {}
    }

    if (nativeDetectorSupported()) {
      const supported = (await window.BarcodeDetector.getSupportedFormats()).filter((f) => DETECTOR_FORMATS.includes(f));
      if (supported.length) {
        const nativeDet = new window.BarcodeDetector({ formats: supported });
        for (const target of attempts) {
          try {
            const hit = pickHit(await nativeDet.detect(target), 'native');
            if (hit) return hit;
          } catch (_) {}
        }
      }
    }

    throw new Error('No barcode or QR code detected in image');
  } finally {
    close(source);
  }
}

/** Start scanning frames from an already-active `video` element (never opens a
 *  second camera stream). Returns a synchronous `stop()` function. */
export async function startScan(video, onResult, onError = console.warn) {
  const detector = getZXingDetector();
  const frameCanvas = document.createElement('canvas');
  const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
  let alive = true;
  let timer = null;
  let raf = null;

  const stop = () => {
    alive = false;
    if (timer) clearTimeout(timer);
    if (raf) cancelAnimationFrame(raf);
  };

  const tick = async () => {
    if (!alive) return;
    try {
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (frameCanvas.width !== video.videoWidth || frameCanvas.height !== video.videoHeight) {
          frameCanvas.width = video.videoWidth;
          frameCanvas.height = video.videoHeight;
        }
        frameCtx.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);
        const codes = await detector.detect(frameCanvas);
        if (alive && codes.length) {
          const hit = pickHit(codes, 'zxing-wasm');
          if (hit && hit.text) {
            stop();
            onResult(hit);
            return;
          }
        }
      }
    } catch (e) {
      if (alive) onError(e);
    }
    if (alive) {
      timer = setTimeout(() => {
        if (alive) raf = requestAnimationFrame(tick);
      }, 110);
    }
  };

  raf = requestAnimationFrame(tick);
  return stop;
}
