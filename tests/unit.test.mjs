/* Unit & barcode round-trip tests for pure modules: db normalization/encryption/CSV,
 * scanner format mapping, catalog integrity, bwip-js -> zxing-wasm round-trip across
 * all 14 symbologies. Zero network. Run: vitest run */
import { describe, it, expect, beforeAll } from 'vitest';
import 'fake-indexeddb/auto';
import bwipjs from 'bwip-js';
import { readBarcodes } from 'zxing-wasm/reader';
import { zipSync, strToU8 } from 'fflate';

let db, effectiveCategory, expiryStatus, isVoucherCard, normalizeCard, sortCards, CATALOG, CATEGORIES, REGION_LABELS, FORMATS,
  mapScanFormat, normalizeScannedValue, buildBwipOptions, validateCode, resolveCode, displayMode, isQRish,
  encodeCardShare, decodeCardShare, buildShareUrl, encodeWalletTransfer, decodeWalletTransfer,
  parsePkPassBytes, matchCardPrefix, distanceMeters, findNearbyCards, formatDistance, createPinRecord, verifyPin,
  searchShopLogos, isAllowedImageUrl, normalizeBrandQuery, searchStoreLocations, findCatalogLogoMatch, mergeStoreLocations,
  detectInstallPlatform, shouldShowLanding;

beforeAll(async () => {
  ({ db, effectiveCategory, expiryStatus, isVoucherCard, normalizeCard, sortCards } = await import('../src/db.js'));
  ({ CATALOG, CATEGORIES, REGION_LABELS, FORMATS } = await import('../src/catalog.js'));
  ({ mapScanFormat, normalizeScannedValue } = await import('../src/scanner.js'));
  ({ buildBwipOptions, validateCode, resolveCode, displayMode, isQRish } = await import('../src/barcode.js'));
  ({ encodeCardShare, decodeCardShare, buildShareUrl, encodeWalletTransfer, decodeWalletTransfer } = await import('../src/share.js'));
  ({ parsePkPassBytes } = await import('../src/pkpass.js'));
  ({ matchCardPrefix } = await import('../src/prefixes.js'));
  ({ distanceMeters, findNearbyCards, formatDistance } = await import('../src/geo.js'));
  ({ createPinRecord, verifyPin } = await import('../src/lock.js'));
  ({ searchShopLogos, isAllowedImageUrl } = await import('../worker/logo-search.mjs'));
  ({ normalizeBrandQuery, searchStoreLocations } = await import('../worker/store-locations.mjs'));
  ({ findCatalogLogoMatch } = await import('../src/logo-search.js'));
  ({ mergeStoreLocations } = await import('../src/store-locations.js'));
  ({ detectInstallPlatform, shouldShowLanding } = await import('../src/install.js'));
});

const card = (over = {}) => ({
  id: over.id ?? Math.random().toString(36).slice(2),
  name: over.name ?? 'Test Card',
  number: over.number ?? '123456',
  format: 'CODE128',
  color: '#52525b',
  archived: false,
  createdAt: Date.now(),
  ...over,
});

describe('scanner format mapping & value normalization', () => {
  it('maps 2D symbologies accurately', () => {
    expect(mapScanFormat('qr_code')).toEqual({ format: 'QR', displayFormat: 'qr' });
    expect(mapScanFormat('QRCode')).toEqual({ format: 'QR', displayFormat: 'qr' });
    expect(mapScanFormat('aztec')).toEqual({ format: 'AZTEC', displayFormat: 'aztec' });
    expect(mapScanFormat('AZTEC')).toEqual({ format: 'AZTEC', displayFormat: 'aztec' });
    expect(mapScanFormat('data_matrix')).toEqual({ format: 'DATA_MATRIX', displayFormat: 'datamatrix' });
    expect(mapScanFormat('DataMatrix')).toEqual({ format: 'DATA_MATRIX', displayFormat: 'datamatrix' });
    expect(mapScanFormat('pdf417')).toEqual({ format: 'PDF417', displayFormat: 'pdf417' });
    expect(mapScanFormat('PDF_417')).toEqual({ format: 'PDF417', displayFormat: 'pdf417' });
  });

  it('maps linear symbologies accurately (including ITF, UPC-E, Code 93, Codabar)', () => {
    expect(mapScanFormat('ean_13').format).toBe('EAN13');
    expect(mapScanFormat('ean_8').format).toBe('EAN8');
    expect(mapScanFormat('upc_a').format).toBe('UPC');
    expect(mapScanFormat('upc_e').format).toBe('UPCE');
    expect(mapScanFormat('code_128').format).toBe('CODE128');
    expect(mapScanFormat('code_39').format).toBe('CODE39');
    expect(mapScanFormat('code_93').format).toBe('CODE93');
    expect(mapScanFormat('itf').format).toBe('ITF');
    expect(mapScanFormat('itf_14').format).toBe('ITF14');
    expect(mapScanFormat('codabar').format).toBe('CODABAR');
    expect(mapScanFormat('ean_13').displayFormat).toBe('barcode');
  });

  it('maps legacy numeric ZXing enum values cleanly (including AZTEC=0)', () => {
    expect(mapScanFormat('0')).toEqual({ format: 'AZTEC', displayFormat: 'aztec' });
    expect(mapScanFormat('4')).toEqual({ format: 'CODE128', displayFormat: 'barcode' });
    expect(mapScanFormat('5')).toEqual({ format: 'DATA_MATRIX', displayFormat: 'datamatrix' });
    expect(mapScanFormat('7')).toEqual({ format: 'EAN13', displayFormat: 'barcode' });
    expect(mapScanFormat('10')).toEqual({ format: 'PDF417', displayFormat: 'pdf417' });
    expect(mapScanFormat('11')).toEqual({ format: 'QR', displayFormat: 'qr' });
  });

  it('normalizes ZXing-expanded UPC-A (13->12) and UPC-E (13->8) values', () => {
    expect(normalizeScannedValue('UPC', '0012345678905')).toBe('012345678905');
    expect(normalizeScannedValue('UPCE', '0042100005264')).toBe('04252614');
  });

  it('falls back to CODE128/barcode for unknown formats', () => {
    expect(mapScanFormat('mystery')).toEqual({ format: 'CODE128', displayFormat: 'barcode' });
    expect(mapScanFormat(undefined)).toEqual({ format: 'CODE128', displayFormat: 'barcode' });
  });
});

describe('db duplicate guard', () => {
  it('finds an active duplicate by name+number', async () => {
    await db.clearCards();
    await db.putCard(card({ id: 'a', name: 'Nectar', number: '999' }));
    expect(await db.findActiveDuplicate({ name: 'nectar ', number: ' 999' })).toBeTruthy();
    expect(await db.findActiveDuplicate({ name: 'Nectar', number: '998' })).toBeNull();
  });
  it('ignores archived cards', async () => {
    await db.clearCards();
    await db.putCard(card({ id: 'b', name: 'Nectar', number: '999', archived: true }));
    expect(await db.findActiveDuplicate({ name: 'Nectar', number: '999' })).toBeNull();
  });
  it('matches by catalog logo id when provided', async () => {
    await db.clearCards();
    await db.putCard(card({ id: 'c', name: 'Whatever', number: '777', logo: 'nectar' }));
    expect(await db.findActiveDuplicate({ name: 'Nectar', number: '777', logo: 'nectar' })).toBeTruthy();
    expect(await db.findActiveDuplicate({ name: 'Nectar', number: '777', logo: 'tesco' })).toBeNull();
  });
  it('groups duplicates sharing brand+number and never auto-deletes', async () => {
    await db.clearCards();
    await db.putCard(card({ id: 'd1', name: 'Nectar', number: '555' }));
    await db.putCard(card({ id: 'd2', name: 'Nectar', number: '555' }));
    await db.putCard(card({ id: 'd3', name: 'Other', number: '555' }));
    const groups = await db.duplicateGroups();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(2);
    await db.clearCards();
  });
});

describe('db import, encrypted backup, and Catima CSV import', () => {
  it('round-trips export/import', async () => {
    await db.clearCards();
    await db.putCard(card({ id: 'r1', name: 'Round', number: '42' }));
    const json = await db.export();
    await db.clearCards();
    const n = await db.import(json);
    expect(n).toBe(1);
    expect((await db.listCards())[0].number).toBe('42');
  });

  it('round-trips WebCrypto AES-GCM encrypted backup and rejects wrong passphrase', async () => {
    await db.clearCards();
    await db.putCard(card({ id: 'enc1', name: 'Tesco Clubcard', number: '6340040123456789', format: 'AZTEC', displayFormat: 'aztec' }));
    const enc = await db.exportEncrypted('correct-horse-battery');
    const parsed = JSON.parse(enc);
    expect(parsed.encrypted).toBe(true);
    expect(enc).not.toContain('6340040123456789');

    await db.clearCards();
    await expect(db.importAuto(enc, () => 'wrong-passphrase')).rejects.toThrow(/Incorrect passphrase/);
    const n = await db.importAuto(enc, () => 'correct-horse-battery');
    expect(n).toBe(1);
    const loaded = (await db.listCards())[0];
    expect(loaded.number).toBe('6340040123456789');
    expect(loaded.displayFormat).toBe('aztec');
  });

  it('imports Catima-style CSV backups cleanly', async () => {
    await db.clearCards();
    const csv = [
      '_id,store,note,cardid,barcodetype,headercolor,starstatus,archive',
      '1,Tesco Clubcard,"My note",9999000011112222,AZTEC,-16777216,1,0',
      '2,Lidl Plus,,555123456,QR_CODE,,0,0',
    ].join('\n');
    const n = await db.importAuto(csv);
    expect(n).toBe(2);
    const cards = await db.listCards();
    const tesco = cards.find((c) => c.name === 'Tesco Clubcard');
    expect(tesco.format).toBe('AZTEC');
    expect(tesco.displayFormat).toBe('aztec');
    expect(tesco.favorite).toBe(true);
    expect(tesco.notes).toBe('My note');
    const lidl = cards.find((c) => c.name === 'Lidl Plus');
    expect(lidl.format).toBe('QR');
    expect(lidl.displayFormat).toBe('qr');
  });

  it('rejects non-bonuspoint JSON', async () => {
    await expect(db.import('{"app":"other","cards":[]}')).rejects.toThrow();
    await expect(db.import('not json at all')).rejects.toThrow();
    await expect(db.import('{"app":"bonuspoint"}')).rejects.toThrow();
  });

  it('normalizes malformed card entries defensively', async () => {
    await db.clearCards();
    const n = await db.import(JSON.stringify({
      app: 'bonuspoint',
      cards: [
        null,
        { name: 'ok', number: '1' },
        { name: 'x'.repeat(200), number: '2', format: 'JUNK', color: 'red', photos: ['a', 5, 'b'], sort: 'nope' },
        { name: 'qr', number: '3', displayFormat: 'qr' },
        { name: 'dm', number: '4', displayFormat: 'datamatrix' },
        { name: 'badfmt', number: '5', displayFormat: 'square' },
      ],
    }));
    expect(n).toBe(5);
    const cards = await db.listCards();
    const junk = cards.find((c) => c.number === '2');
    expect(junk.name.length).toBeLessThanOrEqual(80);
    expect(junk.format).toBe('CODE128');
    expect(junk.color).toBe('#52525b');
    expect(junk.photos).toEqual(['a', 'b']);
    expect(junk.sort).toBeUndefined();
    expect(cards.find((c) => c.number === '3').displayFormat).toBe('qr');
    expect(cards.find((c) => c.number === '4').displayFormat).toBe('datamatrix');
    expect(cards.find((c) => c.number === '5').displayFormat).toBeUndefined();
  });
});

describe('catalog integrity', () => {
  it('has unique ids, known formats, and valid categories', () => {
    const ids = CATALOG.map((c) => c.id);
    const catIds = new Set(CATEGORIES.map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(CATALOG.length).toBeGreaterThanOrEqual(103);
    expect(CATALOG.filter((c) => c.regions.includes('GB')).length).toBeGreaterThanOrEqual(40);
    expect(CATALOG.filter((c) => c.regions.includes('US')).length).toBeGreaterThanOrEqual(38);
    expect(CATALOG.filter((c) => c.regions.includes('JP')).length).toBeGreaterThanOrEqual(25);
    for (const c of CATALOG) {
      expect(FORMATS).toContain(c.format);
      expect(catIds.has(c.category)).toBe(true);
    }
  });
  it('tags every entry with valid regions and labels exist', () => {
    const valid = new Set(['GB', 'US', 'CA', 'JP', 'EU']);
    for (const c of CATALOG) {
      expect(c.regions.length).toBeGreaterThan(0);
      for (const r of c.regions) expect(valid.has(r)).toBe(true);
    }
    for (const r of [...valid, 'ALL']) expect(REGION_LABELS[r]).toBeTruthy();
  });
});

describe('format resolution precedence & validation', () => {
  it('resolves display modes across all 2D & linear formats', () => {
    expect(displayMode({ format: 'AZTEC', number: 'ALNUM:PAYLOAD' })).toBe('aztec');
    expect(displayMode({ format: 'DATA_MATRIX', number: 'DM123' })).toBe('datamatrix');
    expect(displayMode({ format: 'PDF417', number: 'P123' })).toBe('pdf417');
    expect(displayMode({ format: 'AZTEC', displayFormat: 'barcode', number: '1' })).toBe('barcode');
    expect(displayMode({ format: 'CODE128', displayFormat: 'aztec', number: '1' })).toBe('aztec');
    expect(displayMode({ format: 'CODE128', displayFormat: 'qr', number: '1' })).toBe('qr');
  });

  it('keeps long numeric card numbers as linear barcodes (no auto-QR)', () => {
    expect(isQRish('8123456789012345678')).toBe(false);
    expect(isQRish('812345678901234578')).toBe(false);
    expect(isQRish('ALNUM:PAYLOAD123')).toBe(true);
    expect(isQRish('')).toBe(false);
  });

  it('stored card format wins over catalog hint and heuristic', () => {
    const tesco = { code: 'aztec' };
    expect(resolveCode({ format: 'EAN13', number: '9994058389105' }, tesco)).toBe('EAN13');
    expect(resolveCode({ format: 'CODE39', number: 'ABC123' }, tesco)).toBe('CODE39');
  });

  it('heuristic: 12-digit valid check -> UPC-A (not EAN13!), 13-digit -> EAN13, 14-digit -> ITF14', () => {
    expect(resolveCode({ number: '012345678905' })).toBe('UPC');
    expect(resolveCode({ number: '012345678909' })).toBe('CODE128');
    expect(resolveCode({ number: '9994058389105' })).toBe('EAN13');
    expect(resolveCode({ number: '9994058389100' })).toBe('CODE128');
    expect(resolveCode({ number: '00099940583896' })).toBe('ITF14');
    expect(resolveCode({ number: '00099940583890' })).toBe('CODE128');
    expect(resolveCode({ number: '9999000011112222999' })).toBe('CODE128');
  });

  it('validates format constraints cleanly', () => {
    expect(validateCode('EAN13', '9994058389105').ok).toBe(true);
    expect(validateCode('EAN13', '9994058389100').ok).toBe(false);
    expect(validateCode('ITF', '1234567890').ok).toBe(true);
    expect(validateCode('ITF', '12345').ok).toBe(false);
    expect(validateCode('CODE39', 'lowercase').ok).toBe(false);
  });
});

describe('bwip-js -> zxing-wasm encode/decode round-trip (all 14 formats)', () => {
  const cases = [
    ['CODE128', '6340040123456789012', 'CODE128'],
    ['CODE128', 'BONUS-POINT-2026', 'CODE128'],
    ['EAN13', '5012345678900', 'EAN13'],
    ['EAN8', '96385074', 'EAN8'],
    ['UPC', '012345678905', 'UPC'],
    ['UPCE', '04252614', 'UPCE'],
    ['CODE39', 'ABC-12345', 'CODE39'],
    ['CODE93', 'ABC12345', 'CODE93'],
    ['ITF', '1234567890123456', 'ITF'],
    ['ITF14', '10012345678902', 'ITF'],
    ['CODABAR', 'A123456789B', 'CODABAR'],
    ['qr', 'https://lidlplus.com/card/9876543210', 'QR'],
    ['aztec', 'https://tesco.com/clubcard/1234567890123456', 'AZTEC'],
    ['datamatrix', 'DM-LOYALTY-9876543210', 'DATA_MATRIX'],
    ['pdf417', 'PDF417-MEMBER-00112233', 'PDF417'],
  ];

  for (const [format, payload, expectedScannedFormat] of cases) {
    it(`encodes and decodes ${format} (${payload}) identically`, async () => {
      const opts = buildBwipOptions(format, payload, { scale: 3 });
      const png = await bwipjs.toBuffer(opts);
      // For UPC-A, ZXing-C++ only distinguishes UPCA from EAN13 when UPCA hint is requested or leading 0 stripped
      const readOpts = format === 'UPC'
        ? { tryHarder: true, formats: ['UPCA'] }
        : { tryHarder: true };
      const results = await readBarcodes(new Blob([png], { type: 'image/png' }), readOpts);
      expect(results.length).toBeGreaterThan(0);
      const hit = results[0];
      const mapped = mapScanFormat(hit.format);
      expect(mapped.format).toBe(expectedScannedFormat);
      expect(normalizeScannedValue(mapped.format, hit.text)).toBe(payload);
    });
  }
});

describe('payload field (2D codes distinct from display number)', () => {
  it('round-trips a payload through export/import with a length cap', async () => {
    await db.clearCards();
    const longPayload = 'X'.repeat(5000);
    await db.putCard(card({ id: 'p1', name: 'Club', number: '9999000011112222', payload: 'SYNTH:PAYLOAD' }));
    const data = JSON.parse(await db.export());
    data.cards.push({ id: 'p2', name: 'Huge', number: '88887777', payload: longPayload, format: 'AZTEC' });
    await db.import(JSON.stringify(data));
    const p1 = (await db.listCards()).find((c) => c.id === 'p1');
    expect(p1.payload).toBe('SYNTH:PAYLOAD');
    const p2 = (await db.listCards()).find((c) => c.id === 'p2');
    expect(p2.payload).toBe('X'.repeat(2000));
    expect(p2.displayFormat).toBeUndefined();
  });
});

describe('zero-cloud card & wallet sharing (share.js)', () => {
  it('round-trips single card share URL and strips private fields', () => {
    const src = card({
      id: 's1', name: 'Tesco Clubcard', number: '6340040123456789',
      format: 'AZTEC', displayFormat: 'aztec', logo: 'tesco',
      pin: '9999', notes: 'private note', photos: ['data:image/jpeg;base64,abc'],
      locations: [{ lat: 51.5, lng: -0.1, label: 'Local' }],
    });
    const encoded = encodeCardShare(src);
    expect(encoded.startsWith('bp1:')).toBe(true);
    const url = buildShareUrl(src, 'https://bonuspoint.example/');
    expect(url.startsWith('https://bonuspoint.example/#import=bp1:')).toBe(true);
    const decoded = decodeCardShare(url);
    expect(decoded.name).toBe('Tesco Clubcard');
    expect(decoded.number).toBe('6340040123456789');
    expect(decoded.format).toBe('AZTEC');
    expect(decoded.logo).toBe('tesco');
    expect(decoded.pin).toBeUndefined();
    expect(decoded.notes).toBeUndefined();
    expect(decoded.photos).toBeUndefined();
    expect(decoded.locations).toBeUndefined();
  });

  it('round-trips compressed multi-card wallet transfers', async () => {
    const cards = [
      card({ id: 'w1', name: 'Boots Advantage', number: '633174000111', logo: 'boots' }),
      card({ id: 'w2', name: 'IKEA Family', number: '627598000222', format: 'CODE39', logo: 'ikea' }),
      card({ id: 'w3', name: 'Old Archived', number: '000', archived: true }),
    ];
    const encoded = await encodeWalletTransfer(cards);
    expect(encoded.startsWith('bpw1:') || encoded.startsWith('bpw0:')).toBe(true);
    const decoded = await decodeWalletTransfer(encoded);
    expect(decoded).toHaveLength(2);
    expect(decoded[0].name).toBe('Boots Advantage');
    expect(decoded[1].format).toBe('CODE39');
  });
});

describe('Apple Wallet .pkpass importer (pkpass.js)', () => {
  it('extracts Aztec, QR, PDF417, colors, expiry, and embedded logo offline', () => {
    const pngStub = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const zipBytes = zipSync({
      'pass.json': strToU8(JSON.stringify({
        organizationName: 'Acme Coffee',
        description: 'Loyalty Card',
        backgroundColor: 'rgb(16, 185, 129)',
        foregroundColor: 'rgb(255, 255, 255)',
        expirationDate: '2027-06-30T23:59:59Z',
        barcodes: [{
          format: 'PKBarcodeFormatAztec',
          message: 'ACME-PAYLOAD-9988',
          altText: '99887766',
        }],
        storeCard: { primaryFields: [{ label: 'Points', value: '420' }] },
      })),
      'logo@2x.png': pngStub,
    });
    const parsed = parsePkPassBytes(zipBytes);
    expect(parsed.name).toBe('Acme Coffee');
    expect(parsed.number).toBe('99887766');
    expect(parsed.payload).toBe('ACME-PAYLOAD-9988');
    expect(parsed.format).toBe('AZTEC');
    expect(parsed.displayFormat).toBe('aztec');
    expect(parsed.color).toBe('#10b981');
    expect(parsed.expiresAt).toBe('2027-06-30');
    expect(parsed.customLogo?.startsWith('data:image/png;base64,')).toBe(true);
    expect(parsed.notes).toContain('Points: 420');
  });
});

describe('prefix auto-matching, store geo, PIN lock, and gift-card helpers', () => {
  it('matches well-known loyalty prefixes & URLs', () => {
    expect(matchCardPrefix('6340040123456789')?.id).toBe('tesco');
    expect(matchCardPrefix('9826300012345678')?.id).toBe('nectar');
    expect(matchCardPrefix('6331741234567890')?.id).toBe('boots');
    expect(matchCardPrefix('https://lidlplus.com/u/123')?.id).toBe('lidl');
    expect(matchCardPrefix('111234567890')?.id).toBe('costco');
    expect(matchCardPrefix('9826250012345678')?.id).toBe('marks-spencer');
    expect(matchCardPrefix('https://www.uniqlo.com/uk/member/1')?.id).toBe('uniqlo');
    expect(matchCardPrefix('https://www.aeon.com/app/card')?.id).toBe('aeon');
    expect(matchCardPrefix('1234567890')).toBeNull();
  });

  it('computes Haversine distances and filters nearby stores cleanly', () => {
    const london = { lat: 51.5074, lng: -0.1278 };
    const near = { lat: 51.5080, lng: -0.1280 }; // ~70m away
    const far = { lat: 51.5200, lng: -0.1278 };  // ~1.4km away
    expect(distanceMeters(london, near)).toBeLessThan(150);
    const cards = [
      card({ id: 'g1', name: 'Far', locations: [far] }),
      card({ id: 'g2', name: 'Near', locations: [near] }),
      card({ id: 'g3', name: 'Arch', archived: true, locations: [near] }),
    ];
    const hits = findNearbyCards(cards, london, 250);
    expect(hits).toHaveLength(1);
    expect(hits[0].card.id).toBe('g2');
  });

  it('creates and verifies salted SHA-256 PIN lock records', async () => {
    const rec = await createPinRecord('2580');
    expect(await verifyPin('2580', rec)).toBe(true);
    expect(await verifyPin('0000', rec)).toBe(false);
    await expect(createPinRecord('12')).rejects.toThrow();
  });

  it('persists balance, pin, expiresAt, category, locations and computes expiryStatus', async () => {
    await db.clearCards();
    await db.putCard(card({
      id: 'gift1', name: 'Gift', number: '7777', logo: 'tesco',
      balance: { amount: 25.5, currency: '£', updatedAt: 1000 },
      pin: '4321', expiresAt: '2026-12-20',
      locations: [{ lat: 51.5, lng: -0.1, label: 'Oxford St' }],
    }));
    const saved = await db.getCard('gift1');
    expect(saved.balance.amount).toBe(25.5);
    expect(saved.pin).toBe('4321');
    expect(saved.expiresAt).toBe('2026-12-20');
    expect(effectiveCategory(saved)).toBe('supermarket');
    expect(expiryStatus('2026-12-20', Date.parse('2026-12-15T12:00:00Z')).state).toBe('soon');
    expect(expiryStatus('2026-12-01', Date.parse('2026-12-15T12:00:00Z')).state).toBe('expired');
  });
});

describe('star bump-to-top sorting & emoji removal', () => {
  it('pins starred cards to top across recent, az, and custom sort modes', () => {
    const cards = [
      card({ id: 'a', name: 'Alpha', createdAt: 1000, lastUsedAt: 5000, sort: 0, favorite: false }),
      card({ id: 'b', name: 'Zebra', createdAt: 1000, lastUsedAt: 1000, sort: 2, favorite: true, starredAt: 9000 }),
      card({ id: 'c', name: 'Mango', createdAt: 1000, lastUsedAt: 2000, sort: 1, favorite: true, starredAt: 12000 }),
    ];
    expect(sortCards(cards, 'recent').map((c) => c.id)).toEqual(['c', 'b', 'a']);
    expect(sortCards(cards, 'az').map((c) => c.id)).toEqual(['c', 'b', 'a']);
    // In custom mode, starred cards still come first, ordered among themselves by sort
    expect(sortCards(cards, 'custom').map((c) => c.id)).toEqual(['c', 'b', 'a']);

    const unstarred = cards.map((c) => (c.id === 'c' ? { ...c, favorite: false, starredAt: undefined } : c));
    expect(sortCards(unstarred, 'az').map((c) => c.id)).toEqual(['b', 'a', 'c']);
  });

  it('strips emoji customIcon values while keeping image data URLs as customLogo', () => {
    const withEmoji = normalizeCard({ id: 'e1', name: 'Cafe', number: '123', customIcon: '☕' });
    expect(withEmoji.customLogo).toBeUndefined();
    expect(withEmoji.customIcon).toBeUndefined();

    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk';
    const withImage = normalizeCard({ id: 'e2', name: 'Cafe', number: '123', customIcon: dataUrl });
    expect(withImage.customLogo).toBe(dataUrl);
    expect(withImage.customIcon).toBeUndefined();

    for (const mime of ['image/jpeg', 'image/webp', 'image/avif', 'image/x-icon', 'image/svg+xml']) {
      const largeValid = `data:${mime};base64,${'A'.repeat(180_000)}`;
      const c = normalizeCard({ id: `m-${mime}`, name: 'Shop', number: '999', customLogo: largeValid });
      expect(c.customLogo).toBe(largeValid);
      expect(c.customLogo.length).toBeGreaterThan(180_000);
    }
  });
});

describe('worker online shop logo search', () => {
  it('restricts upstream image fetches to allowlisted domains', () => {
    expect(isAllowedImageUrl('https://cdn.brandfetch.io/abc/icon.webp')).toBe(true);
    expect(isAllowedImageUrl('https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg')).toBe(true);
    expect(isAllowedImageUrl('https://www.google.com/s2/favicons?domain=nandos.co.uk&sz=128')).toBe(true);
    expect(isAllowedImageUrl('https://icons.duckduckgo.com/ip3/example.com.ico')).toBe(true);
    expect(isAllowedImageUrl('http://cdn.brandfetch.io/abc/icon.webp')).toBe(false);
    expect(isAllowedImageUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedImageUrl('https://evil.example/logo.png')).toBe(false);
  });

  it('aggregates, inlines, deduplicates, and filters logos from upstream sources', async () => {
    const imgA = new Uint8Array(220).fill(1);
    const imgB = new Uint8Array(220).fill(2);
    const mockFetch = async (url) => {
      const s = String(url);
      if (s.startsWith('https://api.brandfetch.io/')) {
        return new Response(JSON.stringify([
          { name: 'Gail Bakery', domain: 'gailsbread.co.uk', icon: 'https://cdn.brandfetch.io/gail/icon.webp', verified: true, qualityScore: 0.9 },
          { name: 'Bad Host', domain: 'bad.example', icon: 'https://evil.example/icon.png', verified: false },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://itunes.apple.com/')) {
        return new Response(JSON.stringify({
          results: [
            { trackName: "GAIL's Bakery", artistName: "GAIL's", artworkUrl100: 'https://is1-ssl.mzstatic.com/image/gail/100x100bb.jpg' },
            { trackName: 'Duplicate Art', artistName: 'Dup', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/dup/100x100bb.jpg' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://autocomplete.clearbit.com/')) {
        return new Response(JSON.stringify([
          { name: "GAIL's Bakery", domain: 'gailsbread.co.uk' }, // skipped because domain already in Brandfetch
          { name: 'Gail Coffee', domain: 'gailcoffee.com' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s === 'https://cdn.brandfetch.io/gail/icon.webp') {
        return new Response(imgA, { status: 200, headers: { 'Content-Type': 'image/webp' } });
      }
      if (s === 'https://is1-ssl.mzstatic.com/image/gail/100x100bb.jpg') {
        return new Response(imgB, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }
      if (s === 'https://is1-ssl.mzstatic.com/image/dup/100x100bb.jpg') {
        return new Response(imgB, { status: 200, headers: { 'Content-Type': 'image/jpeg' } }); // duplicate bytes -> deduped
      }
      if (s.startsWith('https://www.google.com/s2/favicons')) {
        return new Response(new Uint8Array(50), { status: 200, headers: { 'Content-Type': 'image/png' } }); // too small (<150B) -> dropped
      }
      return new Response('', { status: 404 });
    };

    const res = await searchShopLogos("Gail's", { region: 'GB', fetchImpl: mockFetch });
    expect(res.query).toBe("Gail's");
    expect(res.options).toHaveLength(2);
    expect(res.options[0].source).toBe('brandfetch');
    expect(res.options[0].confident).toBe(true);
    expect(res.options[0].dataUrl.startsWith('data:image/webp;base64,')).toBe(true);
    expect(res.options[1].source).toBe('appstore');
    expect(res.options[1].dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('marks Brandfetch real icons confident even when fallback param is in URL, and rejects non-exact web favicons from confident', async () => {
    const imgA = new Uint8Array(220).fill(7);
    const imgB = new Uint8Array(220).fill(8);
    const mockFetch = async (url) => {
      const s = String(url);
      if (s.startsWith('https://api.brandfetch.io/')) {
        return new Response(JSON.stringify([
          {
            name: 'Waterstones',
            domain: 'waterstones.com',
            icon: 'https://cdn.brandfetch.io/idoqpRjkox/w/128/h/128/fallback/lettermark/icon.webp?c=1ax',
            qualityScore: 0.73,
          },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://itunes.apple.com/')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://autocomplete.clearbit.com/')) {
        return new Response(JSON.stringify([
          { name: 'Waterstone Senior Living', domain: 'waterstonesl.com' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://cdn.brandfetch.io/idoqpRjkox/')) {
        return new Response(imgA, { status: 200, headers: { 'Content-Type': 'image/webp' } });
      }
      if (s.startsWith('https://www.google.com/s2/favicons')) {
        return new Response(imgB, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      return new Response('', { status: 404 });
    };

    const res = await searchShopLogos('Waterstones', { region: 'GB', fetchImpl: mockFetch });
    expect(res.options[0].source).toBe('brandfetch');
    expect(res.options[0].confident).toBe(true);
    const webOpt = res.options.find((o) => o.source === 'web');
    expect(webOpt).toBeTruthy();
    expect(webOpt.confident).toBe(false);
  });

  it('drops unrelated upstream app matches and supports offline catalog logo matching', async () => {
    const imgA = new Uint8Array(220).fill(7);
    const mockFetch = async (url) => {
      const s = String(url);
      if (s.startsWith('https://api.brandfetch.io/')) {
        return new Response(JSON.stringify([
          { name: 'Waterstones', domain: 'waterstones.com', icon: 'https://cdn.brandfetch.io/ws/icon.webp', verified: true, qualityScore: 0.8 },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://itunes.apple.com/')) {
        return new Response(JSON.stringify({
          results: [
            { trackName: 'Boots: Beauty & Pharmacy', artistName: 'Boots', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/boots/100x100bb.jpg' },
            { trackName: 'Waterstones', artistName: 'Waterstones', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/ws/100x100bb.jpg' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://autocomplete.clearbit.com/')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://cdn.brandfetch.io/ws/')) {
        return new Response(imgA, { status: 200, headers: { 'Content-Type': 'image/webp' } });
      }
      if (s.startsWith('https://is1-ssl.mzstatic.com/image/ws/')) {
        return new Response(new Uint8Array(220).fill(8), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }
      return new Response('', { status: 404 });
    };

    const res = await searchShopLogos('Waterstones', { region: 'GB', fetchImpl: mockFetch });
    expect(res.options.every((o) => o.label.toLowerCase().includes('waterstone'))).toBe(true);
    expect(res.options.some((o) => o.label.includes('Boots'))).toBe(false);
    expect(findCatalogLogoMatch('Tesco')?.id).toBe('tesco');
    expect(findCatalogLogoMatch('Boots Advantage')?.id).toBe('boots');
    expect(findCatalogLogoMatch('Waterstones')).toBeNull();
  });
});

describe('store locations lookup, voucher gating, and barcode scaling', () => {
  it('strips loyalty suffixes in normalizeBrandQuery while keeping standalone Nectar', () => {
    expect(normalizeBrandQuery('Tesco Clubcard')).toBe('Tesco');
    expect(normalizeBrandQuery('Boots Advantage')).toBe('Boots');
    expect(normalizeBrandQuery('Nectar')).toBe('Nectar');
    expect(normalizeBrandQuery('MUJI (無印良品)')).toBe('MUJI');
  });

  it('parses Photon store POIs, deduplicates nearby pins, and falls back to Nominatim', async () => {
    const photonFetch = async (url) => {
      if (String(url).startsWith('https://photon.komoot.io/')) {
        return new Response(JSON.stringify({
          features: [
            {
              geometry: { coordinates: [-0.127, 51.507] },
              properties: { name: 'Tesco', osm_key: 'shop', street: 'Strand', city: 'London', postcode: 'WC2N 5LR' },
            },
            {
              geometry: { coordinates: [-0.1271, 51.5071] }, // ~13m duplicate
              properties: { name: 'Tesco Express', osm_key: 'shop', street: 'Strand', city: 'London' },
            },
            {
              geometry: { coordinates: [-0.128, 51.508] },
              properties: { name: 'Tesco Road', osm_key: 'highway', street: 'Tesco Road' }, // highway ignored
            },
            {
              geometry: { coordinates: [-0.105, 51.515] },
              properties: { name: 'Tesco', osm_key: 'shop', street: 'Holborn', city: 'London' },
            },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    };
    const res = await searchStoreLocations('Tesco Clubcard', { lat: 51.5074, lng: -0.1278, fetchImpl: photonFetch });
    expect(res.brand).toBe('Tesco');
    expect(res.locations).toHaveLength(2);
    expect(res.locations[0].label).toContain('Strand');
    expect(res.locations[0].distance).toBeLessThan(res.locations[1].distance);

    const nomFallbackFetch = async (url) => {
      if (String(url).startsWith('https://photon.komoot.io/')) return new Response('', { status: 503 });
      if (String(url).startsWith('https://nominatim.openstreetmap.org/')) {
        return new Response(JSON.stringify([
          { name: 'Boots', lat: '51.5179', lon: '-0.1084', class: 'amenity', address: { road: 'Holborn', city: 'London', postcode: 'EC1N 2TD' } },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    };
    const nomRes = await searchStoreLocations('Boots Advantage', { region: 'GB', fetchImpl: nomFallbackFetch });
    expect(nomRes.locations).toHaveLength(1);
    expect(nomRes.locations[0].address).toContain('Holborn');

    // Region countrycode filtering on Photon when no GPS coords/area are given
    const regionPhotonFetch = async (url) => {
      if (String(url).startsWith('https://photon.komoot.io/')) {
        return new Response(JSON.stringify({
          features: [
            { geometry: { coordinates: [14.4, 50.0] }, properties: { name: 'Tesco', osm_key: 'shop', street: 'Narodni', countrycode: 'CZ' } },
            { geometry: { coordinates: [-0.12, 51.5] }, properties: { name: 'Tesco', osm_key: 'shop', street: 'Strand', countrycode: 'GB' } },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    };
    const regRes = await searchStoreLocations('Tesco', { region: 'GB', fetchImpl: regionPhotonFetch });
    expect(regRes.locations).toHaveLength(1);
    expect(regRes.locations[0].label).toContain('Strand');

    expect(formatDistance(35)).toBe('< 50 m');
    expect(formatDistance(420)).toBe('420 m');
    expect(formatDistance(1460)).toBe('1.5 km');
  });

  it('merges manual and auto locations up to 25 and gates voucher balance via isVoucherCard', () => {
    const merged = mergeStoreLocations(
      [{ lat: 51.5, lng: -0.1, label: 'My Manual Pin' }],
      [
        { lat: 51.5001, lng: -0.1001, label: 'Duplicate Auto Pin' },
        { lat: 51.52, lng: -0.12, label: 'Branch 2', address: 'High St' },
      ],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0].label).toBe('My Manual Pin');
    expect(merged[0].auto).toBeUndefined();
    expect(merged[1].auto).toBe(true);

    expect(isVoucherCard({ category: 'supermarket' })).toBe(false);
    expect(isVoucherCard({ category: 'gift' })).toBe(true);
    expect(isVoucherCard({ isVoucher: true })).toBe(true);
    expect(isVoucherCard({ isVoucher: false, balance: { amount: 10 } })).toBe(false);

    const norm = normalizeCard({
      name: 'Shop',
      number: '123',
      logoOptOut: true,
      isVoucher: true,
      locations: Array.from({ length: 10 }, (_, i) => ({ lat: 51.5 + i * 0.01, lng: -0.1, label: `S${i}`, address: `Addr ${i}`, auto: true })),
    });
    expect(norm.logoOptOut).toBe(true);
    expect(norm.isVoucher).toBe(true);
    expect(norm.locations).toHaveLength(10);
    expect(norm.locations[0].address).toBe('Addr 0');
    expect(norm.locations[0].auto).toBe(true);

    expect(buildBwipOptions('qr', 'HELLO', { scale: 8 }).scale).toBe(8);
    expect(buildBwipOptions('qr', 'HELLO', { scale: 15 }).scale).toBe(10);
  });
});

describe('PWA install detection, landing routing, and browserMode API fallback', () => {
  it('detects iOS Safari, iOS Chrome, iPad, Android, and standalone mode cleanly', () => {
    const iosSafari = detectInstallPlatform(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      { standalone: false },
      {}
    );
    expect(iosSafari.isIOS).toBe(true);
    expect(iosSafari.isIOSSafari).toBe(true);
    expect(iosSafari.isIOSOtherBrowser).toBe(false);

    const iosChrome = detectInstallPlatform(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
      { standalone: false },
      {}
    );
    expect(iosChrome.isIOS).toBe(true);
    expect(iosChrome.isIOSSafari).toBe(false);
    expect(iosChrome.isIOSOtherBrowser).toBe(true);

    const ipadDesktopUA = detectInstallPlatform(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      { platform: 'MacIntel', maxTouchPoints: 5, standalone: false },
      {}
    );
    expect(ipadDesktopUA.isIPad).toBe(true);
    expect(ipadDesktopUA.isIOS).toBe(true);

    const android = detectInstallPlatform(
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
      {},
      {}
    );
    expect(android.isAndroid).toBe(true);
    expect(android.isDesktop).toBe(false);

    const standalone = detectInstallPlatform('Android', { standalone: false }, { matchMedia: () => ({ matches: true }) });
    expect(standalone.isStandalone).toBe(true);
  });

  it('shows landing page on normal web visit and skips it when launched as app, shortcut, or import link', () => {
    const webWin = { matchMedia: () => ({ matches: false }) };
    const installedWin = { matchMedia: () => ({ matches: true }) };
    expect(shouldShowLanding({ search: '', hash: '' }, {}, webWin)).toBe(true);
    expect(shouldShowLanding({ search: '?app=1', hash: '' }, {}, webWin)).toBe(false);
    expect(shouldShowLanding({ search: '?action=scan', hash: '' }, {}, webWin)).toBe(false);
    expect(shouldShowLanding({ search: '', hash: '#import=bp1:abc' }, {}, webWin)).toBe(false);
    expect(shouldShowLanding({ search: '', hash: '' }, { standalone: true }, webWin)).toBe(false);
    expect(shouldShowLanding({ search: '', hash: '' }, {}, installedWin)).toBe(false);
  });

  it('omits User-Agent header and skips non-CORS sources in browserMode', async () => {
    const seenHeaders = [];
    const seenUrls = [];
    const mockFetch = async (url, init = {}) => {
      const s = String(url);
      seenUrls.push(s);
      seenHeaders.push(init.headers || {});
      if (s.startsWith('https://api.brandfetch.io/')) {
        return new Response(JSON.stringify([
          { name: 'Waterstones', domain: 'waterstones.com', icon: 'https://cdn.brandfetch.io/ws/icon.webp', verified: true, qualityScore: 0.8 },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://cdn.brandfetch.io/ws/')) {
        return new Response(new Uint8Array(220).fill(5), { status: 200, headers: { 'Content-Type': 'image/webp' } });
      }
      if (s.startsWith('https://itunes.apple.com/')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.startsWith('https://photon.komoot.io/')) {
        return new Response(JSON.stringify({ features: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    };

    const logoRes = await searchShopLogos('Waterstones', { region: 'GB', fetchImpl: mockFetch, browserMode: true });
    expect(logoRes.options).toHaveLength(1);
    expect(logoRes.options[0].confident).toBe(true);
    expect(seenUrls.some((u) => u.includes('clearbit.com') || u.includes('google.com/s2'))).toBe(false);

    await searchStoreLocations('Waterstones', { region: 'GB', fetchImpl: mockFetch, browserMode: true });
    expect(seenUrls.some((u) => u.includes('nominatim.openstreetmap.org'))).toBe(false);
    expect(seenHeaders.every((h) => !('User-Agent' in h))).toBe(true);
  });
});
