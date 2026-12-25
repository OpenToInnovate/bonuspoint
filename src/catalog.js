/**
 * Built-in catalog of popular loyalty chains, tagged by region & category.
 * regions: array of 'GB' | 'US' | 'CA' | 'JP' | 'EU'.
 *
 * Brand-exact visual identity:
 *   color — official brand background (tile face / detail header strip)
 *   ink   — logo colour (defaults #fff); used to tint the bundled SVG
 *   text  — card-name colour on the tile (defaults #fff)
 * `code` — optional symbology hint ('aztec' | 'qr' | 'code39' | 'code128').
 */
export const CATEGORIES = [
  { id: 'supermarket', label: 'Supermarkets', icon: '🛒' },
  { id: 'food', label: 'Food & Coffee', icon: '☕' },
  { id: 'pharmacy', label: 'Health & Pharmacy', icon: '💊' },
  { id: 'retail', label: 'Retail', icon: '🛍️' },
  { id: 'gift', label: 'Vouchers & Gift Cards', icon: '🎁' },
  { id: 'membership', label: 'Memberships', icon: '🪪' },
  { id: 'travel', label: 'Travel', icon: '✈️' },
];

export const CATALOG = [
  // ---------- United Kingdom ----------
  { id: 'tesco', name: 'Tesco Clubcard', color: '#ffffff', text: '#ee1c2e', format: 'CODE128', code: 'aztec', category: 'supermarket', regions: ['GB'] },
  { id: 'sainsburys', name: "Sainsbury's Nectar", color: '#ff6a13', format: 'CODE128', category: 'supermarket', regions: ['GB'] },
  { id: 'nectar', name: 'Nectar', color: '#7a26c9', ink: '#ffffff', text: '#ffffff', format: 'CODE128', code: 'code128', category: 'supermarket', regions: ['GB'] },
  { id: 'boots', name: 'Boots Advantage', color: '#ffffff', text: '#1b448e', format: 'CODE128', category: 'pharmacy', regions: ['GB'] },
  { id: 'asda', name: 'ASDA Rewards', color: '#ffffff', text: '#68a51c', format: 'CODE128', category: 'supermarket', regions: ['GB'] },
  { id: 'morrisons', name: 'Morrisons More', color: '#ffffff', text: '#004f40', format: 'CODE128', category: 'supermarket', regions: ['GB'] },
  { id: 'waitrose', name: 'Waitrose & Partners', color: '#37836e', format: 'CODE128', category: 'supermarket', regions: ['GB'] },
  { id: 'lidl-gb', name: 'Lidl Plus', color: '#0050aa', format: 'CODE128', code: 'qr', category: 'supermarket', regions: ['GB'] },
  { id: 'costa', name: 'Costa Coffee Club', color: '#730723', format: 'CODE128', category: 'food', regions: ['GB'] },
  { id: 'greggs', name: 'Greggs Rewards', color: '#ffffff', text: '#035690', format: 'CODE128', category: 'food', regions: ['GB'] },
  { id: 'ikea', name: 'IKEA Family', color: '#0058a3', ink: '#ffdb00', format: 'CODE128', code: 'code39', category: 'retail', regions: ['GB', 'US', 'CA', 'JP', 'EU'] },
  { id: 'superdrug', name: 'Superdrug', color: '#e4002b', format: 'CODE128', category: 'pharmacy', regions: ['GB'] },
  { id: 'holland-barrett', name: 'Holland & Barrett', color: '#ffffff', text: '#00574a', format: 'CODE128', category: 'pharmacy', regions: ['GB'] },
  { id: 'jd-sports', name: 'JD Sports', color: '#ffffff', text: '#000000', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'john-lewis', name: 'John Lewis & Partners', color: '#ffffff', text: '#000000', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'argos', name: 'Argos', color: '#ffffff', text: '#da291c', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'wagamama', name: 'Wagamama', color: '#1a1a1a', format: 'CODE128', category: 'food', regions: ['GB'] },
  { id: 'nandos', name: "Nando's", color: '#ffffff', text: '#ce1326', format: 'CODE128', category: 'food', regions: ['GB'] },
  { id: 'pret', name: 'Pret A Manger', color: '#8c1724', format: 'CODE128', category: 'food', regions: ['GB'] },
  { id: 'cafenero', name: 'Caffè Nero', color: '#231f20', format: 'CODE128', category: 'food', regions: ['GB'] },
  { id: 'starbucks-uk', name: 'Starbucks UK', color: '#ffffff', text: '#00704a', format: 'CODE128', category: 'food', regions: ['GB'] },

  // ---------- United States ----------
  { id: 'starbucks', name: 'Starbucks', color: '#ffffff', text: '#00704a', format: 'CODE128', category: 'food', regions: ['US', 'CA'] },
  { id: 'cvs', name: 'CVS ExtraCare', color: '#ffffff', text: '#cc0000', format: 'CODE128', category: 'pharmacy', regions: ['US'] },
  { id: 'walgreens', name: 'Walgreens Balance Rewards', color: '#e31837', format: 'CODE128', category: 'pharmacy', regions: ['US'] },
  { id: 'kroger', name: 'Kroger', color: '#0b4ea2', format: 'EAN13', category: 'supermarket', regions: ['US'] },
  { id: 'target', name: 'Target Circle', color: '#cc0000', format: 'CODE128', category: 'retail', regions: ['US'] },
  { id: 'lowes', name: "Lowe's", color: '#ffffff', text: '#004990', format: 'CODE128', category: 'retail', regions: ['US'] },
  { id: 'panera', name: 'Panera', color: '#5d6b2e', format: 'CODE128', category: 'food', regions: ['US'] },
  { id: 'biglots', name: 'Big Lots', color: '#ffffff', text: '#f77f0d', format: 'CODE128', category: 'retail', regions: ['US'] },
  { id: 'samsclub', name: "Sam's Club", color: '#ffffff', text: '#0067a0', format: 'CODE128', category: 'supermarket', regions: ['US'] },
  { id: 'rei', name: 'REI Co-op', color: '#5c6f3f', format: 'CODE128', category: 'retail', regions: ['US'] },
  { id: 'sephora', name: 'Sephora', color: '#000000', format: 'CODE128', category: 'retail', regions: ['US', 'CA', 'GB'] },
  { id: 'bestbuy', name: 'Best Buy', color: '#ffffff', text: '#0046be', format: 'CODE128', category: 'retail', regions: ['US'] },
  { id: 'dunkin', name: "Dunkin'", color: '#ffffff', text: '#ef6a00', format: 'CODE128', category: 'food', regions: ['US'] },
  { id: 'dominos', name: "Domino's", color: '#ffffff', text: '#006491', format: 'CODE128', category: 'food', regions: ['US'] },
  { id: 'traderjoes', name: 'Trader Joe’s', color: '#a02c2c', format: 'CODE128', category: 'supermarket', regions: ['US'] },

  // ---------- Canada ----------
  { id: 'pcoptimum', name: 'PC Optimum', color: '#ffffff', text: '#e01a4f', format: 'CODE128', category: 'supermarket', regions: ['CA'] },
  { id: 'canadiantire', name: 'Canadian Tire Triangle', color: '#ffffff', text: '#ee2524', format: 'CODE128', category: 'retail', regions: ['CA'] },
  { id: 'timhortons', name: 'Tim Hortons', color: '#c8102e', format: 'CODE128', category: 'food', regions: ['CA'] },
  { id: 'rexall', name: 'Rexall Be Well', color: '#0e7c71', format: 'CODE128', category: 'pharmacy', regions: ['CA'] },
  { id: 'sobeys', name: 'Sobeys', color: '#48a548', format: 'CODE128', category: 'supermarket', regions: ['CA'] },
  { id: 'safeway-ca', name: 'Safeway', color: '#ffffff', text: '#d6232a', format: 'CODE128', category: 'supermarket', regions: ['CA', 'US'] },
  { id: 'sportchek', name: 'Sport Chek', color: '#eb1e2f', format: 'CODE128', category: 'retail', regions: ['CA'] },

  // ---------- Japan ----------
  { id: 'rakuten', name: 'Rakuten Points (楽天ポイント)', color: '#bf0000', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'ponta', name: 'Ponta (ポンタ)', color: '#ffffff', text: '#ff9123', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'dpoint', name: 'dポイント (ドコモ)', color: '#cc0033', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'tpoint', name: 'Vポイント (旧Tポイント)', color: '#ffffff', text: '#004098', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'famipay', name: 'FamiPay (ファミペイ)', color: '#ffffff', text: '#00a041', format: 'CODE128', category: 'supermarket', regions: ['JP'] },
  { id: 'lawson', name: 'Lawson Ponta (ローソン)', color: '#ffffff', text: '#1475c5', format: 'CODE128', category: 'supermarket', regions: ['JP'] },
  { id: 'nanaco', name: '7-Eleven nanaco (nanaco)', color: '#ffffff', text: '#009944', format: 'CODE128', category: 'supermarket', regions: ['JP'] },
  { id: 'starbucks-jp', name: 'Starbucks Japan', color: '#ffffff', text: '#00704a', format: 'CODE128', category: 'food', regions: ['JP'] },
  { id: 'biccamera', name: 'Bic Camera (ビックカメラ)', color: '#ffffff', text: '#e60012', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'yodobashi', name: 'Yodobashi (ヨドバシ)', color: '#ffffff', text: '#ed1c24', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'muji', name: 'MUJI (無印良品)', color: '#7f0019', format: 'CODE128', category: 'retail', regions: ['JP', 'GB', 'US'] },

  // ---------- EU (legacy entries kept for existing users) ----------
  { id: 'rewe', name: 'REWE', color: '#ffffff', text: '#cc071e', format: 'CODE128', category: 'supermarket', regions: ['EU'] },
  { id: 'aldi', name: 'Aldi', color: '#ffffff', text: '#202b78', format: 'CODE128', category: 'supermarket', regions: ['EU', 'GB', 'US'] },
  { id: 'lidl', name: 'Lidl', color: '#0050aa', format: 'CODE128', code: 'qr', category: 'supermarket', regions: ['EU'] },
  { id: 'dm', name: 'dm', color: '#002878', format: 'CODE128', category: 'pharmacy', regions: ['EU'] },
  { id: 'metro', name: 'Metro', color: '#002d72', format: 'CODE128', category: 'supermarket', regions: ['EU'] },
  { id: 'rossmann', name: 'Rossmann', color: '#c3002d', format: 'CODE128', category: 'pharmacy', regions: ['EU'] },
  { id: 'carrefour', name: 'Carrefour', color: '#004e9f', format: 'CODE128', category: 'supermarket', regions: ['EU'] },
  { id: 'h&m', name: 'H&M', color: '#e50010', format: 'CODE128', category: 'retail', regions: ['GB', 'US', 'CA', 'JP', 'EU'] },
  { id: 'muller', name: 'Müller', color: '#e30613', format: 'CODE128', category: 'pharmacy', regions: ['EU'] },

  // ---------- Shared Multi-Region (UK / US / Japan) ----------
  { id: 'costco', name: 'Costco', color: '#ffffff', text: '#005daa', format: 'CODE128', category: 'supermarket', regions: ['GB', 'US', 'CA', 'JP'] },
  { id: 'uniqlo', name: 'UNIQLO (ユニクロ)', color: '#ffffff', text: '#ed1d24', format: 'CODE128', code: 'qr', category: 'retail', regions: ['JP', 'GB', 'US'] },
  { id: 'mcdonalds', name: "McDonald's Rewards", color: '#da291c', text: '#ffcc00', format: 'CODE128', code: 'qr', category: 'food', regions: ['GB', 'US', 'CA', 'JP', 'EU'] },
  { id: 'kfc', name: 'KFC Rewards', color: '#e4002b', format: 'CODE128', code: 'qr', category: 'food', regions: ['GB', 'US', 'CA', 'JP'] },
  { id: 'subway', name: 'Subway Rewards', color: '#ffffff', text: '#008938', format: 'CODE128', code: 'qr', category: 'food', regions: ['GB', 'US', 'CA'] },
  { id: 'shell', name: 'Shell Go+', color: '#ffffff', text: '#da291c', format: 'CODE128', code: 'qr', category: 'travel', regions: ['GB', 'US', 'CA', 'EU'] },
  { id: 'bp', name: 'BPme Rewards', color: '#ffffff', text: '#009900', format: 'CODE128', code: 'qr', category: 'travel', regions: ['GB', 'US'] },
  { id: 'decathlon', name: 'Decathlon Membership', color: '#ffffff', text: '#1482c2', format: 'CODE128', category: 'retail', regions: ['GB', 'JP', 'EU'] },
  { id: 'seveneleven', name: '7-Eleven Rewards', color: '#ffffff', text: '#147350', format: 'CODE128', code: 'qr', category: 'supermarket', regions: ['US', 'CA', 'JP'] },

  // ---------- United Kingdom (Expanded) ----------
  { id: 'marks-spencer', name: 'M&S Sparks', color: '#000000', format: 'CODE128', code: 'qr', category: 'supermarket', regions: ['GB'] },
  { id: 'coop-uk', name: 'Co-op Membership', color: '#0076a8', format: 'CODE128', category: 'supermarket', regions: ['GB'] },
  { id: 'iceland', name: 'Iceland Bonus Card', color: '#ffffff', text: '#da1a32', format: 'CODE128', category: 'supermarket', regions: ['GB'] },
  { id: 'bq', name: 'B&Q Club', color: '#ffffff', text: '#ff6600', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'pets-at-home', name: 'Pets at Home VIP', color: '#ffffff', text: '#002828', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'currys', name: 'Currys Perks', color: '#ffffff', text: '#4c12a1', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'halfords', name: 'Halfords Motoring Club', color: '#ffffff', text: '#333333', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'screwfix', name: 'Screwfix', color: '#ffffff', text: '#00539f', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'whsmith', name: 'WHSmith', color: '#002e85', format: 'CODE128', category: 'retail', regions: ['GB'] },
  { id: 'lush', name: 'Lush', color: '#ffffff', text: '#000000', format: 'CODE128', category: 'retail', regions: ['GB', 'US', 'JP'] },

  // ---------- United States (Expanded) ----------
  { id: 'walmart', name: 'Walmart+', color: '#ffffff', text: '#007dc3', format: 'CODE128', category: 'supermarket', regions: ['US', 'CA'] },
  { id: 'homedepot', name: 'The Home Depot', color: '#ffffff', text: '#f96302', format: 'CODE128', category: 'retail', regions: ['US', 'CA'] },
  { id: 'ulta', name: 'Ulta Beauty Rewards', color: '#000000', format: 'CODE128', category: 'pharmacy', regions: ['US'] },
  { id: 'chipotle', name: 'Chipotle Rewards', color: '#ffffff', text: '#441500', format: 'CODE128', code: 'qr', category: 'food', regions: ['US', 'GB', 'CA'] },
  { id: 'chickfila', name: 'Chick-fil-A One', color: '#dd0031', format: 'CODE128', code: 'qr', category: 'food', regions: ['US'] },
  { id: 'wholefoods', name: 'Whole Foods Market', color: '#00674b', format: 'CODE128', code: 'qr', category: 'supermarket', regions: ['US', 'GB'] },
  { id: 'publix', name: 'Publix Club', color: '#3b873e', format: 'CODE128', category: 'supermarket', regions: ['US'] },
  { id: 'meijer', name: 'Meijer mPerks', color: '#ffffff', text: '#0a4d8c', format: 'CODE128', category: 'supermarket', regions: ['US'] },
  { id: 'gamestop', name: 'GameStop Pro', color: '#ffffff', text: '#000000', format: 'CODE128', category: 'retail', regions: ['US', 'CA'] },
  { id: 'petsmart', name: 'PetSmart Treats', color: '#ffffff', text: '#0064b1', format: 'CODE128', category: 'retail', regions: ['US', 'CA'] },
  { id: 'amc', name: 'AMC Stubs', color: '#b8001f', format: 'CODE128', code: 'qr', category: 'membership', regions: ['US'] },
  { id: 'barnes-noble', name: 'Barnes & Noble Rewards', color: '#ffffff', text: '#366251', format: 'CODE128', category: 'retail', regions: ['US'] },

  // ---------- Japan (Expanded) ----------
  { id: 'aeon', name: 'AEON / WAON (イオン)', color: '#990066', format: 'CODE128', category: 'supermarket', regions: ['JP'] },
  { id: 'matsukiyo', name: 'Matsukiyo (マツモトキヨシ)', color: '#004098', format: 'CODE128', category: 'pharmacy', regions: ['JP'] },
  { id: 'welcia', name: 'Welcia (ウエルシア)', color: '#ffffff', text: '#005bac', format: 'CODE128', category: 'pharmacy', regions: ['JP'] },
  { id: 'donki', name: 'Don Quijote majica (ドン・キホーテ)', color: '#ffe600', text: '#231f20', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'nitori', name: 'Nitori (ニトリ)', color: '#ffffff', text: '#009e96', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'daiso', name: 'Daiso (ダイソー)', color: '#e6005a', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'gu', name: 'GU (ジーユー)', color: '#ffffff', text: '#12298c', format: 'CODE128', code: 'qr', category: 'retail', regions: ['JP'] },
  { id: 'edion', name: 'EDION (エディオン)', color: '#ffffff', text: '#1e51a2', format: 'CODE128', category: 'retail', regions: ['JP'] },
  { id: 'loft', name: 'LOFT (ロフト)', color: '#ffffff', text: '#221815', format: 'CODE128', category: 'retail', regions: ['JP'] },
];

/** Region labels for the add-card header / settings. */
export const REGION_LABELS = {
  GB: 'United Kingdom', US: 'United States', CA: 'Canada', JP: 'Japan', EU: 'Europe', ALL: 'All regions',
};

/** Renderable barcode & 2D formats supported via bwip-js. */
export const FORMATS = [
  'CODE128', 'EAN13', 'EAN8', 'UPC', 'UPCE', 'CODE39', 'CODE93',
  'ITF', 'ITF14', 'CODABAR', 'QR', 'AZTEC', 'DATA_MATRIX', 'PDF417',
];

/** Human-readable labels for each stored or resolved code format. */
export const FORMAT_LABELS = {
  CODE128: 'Code 128',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPC: 'UPC-A',
  UPCE: 'UPC-E',
  CODE39: 'Code 39',
  CODE93: 'Code 93',
  ITF: 'ITF',
  ITF14: 'ITF-14',
  CODABAR: 'Codabar',
  QR: 'QR Code',
  qr: 'QR Code',
  AZTEC: 'Aztec',
  aztec: 'Aztec',
  DATA_MATRIX: 'Data Matrix',
  datamatrix: 'Data Matrix',
  PDF417: 'PDF417',
  pdf417: 'PDF417',
};

/** Formats the camera/image scanner accepts. */
export const SCAN_FORMATS = [
  'ean_13', 'ean_8', 'code_128', 'code_39', 'code_93',
  'upc_a', 'upc_e', 'qr_code', 'itf', 'codabar',
  'aztec', 'data_matrix', 'pdf417',
];

/** Identity defaults for cards without catalog fields (custom cards). */
export function identityOf(entry) {
  return { color: entry?.color || '#52525b', ink: entry?.ink || '#ffffff', text: entry?.text || '#ffffff' };
}
