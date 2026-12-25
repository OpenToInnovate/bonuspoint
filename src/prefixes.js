/**
 * Offline prefix & payload pattern matching for Quick Scan auto-branding.
 * Matches known loyalty card number prefixes or app QR URLs against CATALOG.
 */
import { CATALOG } from './catalog.js';

const PREFIX_RULES = [
  { id: 'tesco', test: (s) => /^634004\d{10,16}$/.test(s) || /tesco\.com/i.test(s) },
  { id: 'nectar', test: (s) => /^98263000\d{8,14}$/.test(s) || /nectar\.com/i.test(s) },
  { id: 'boots', test: (s) => /^633174\d{10,16}$/.test(s) || /boots\.com/i.test(s) },
  { id: 'ikea', test: (s) => /^627598\d{10,16}$/.test(s) || /ikea\.com/i.test(s) },
  { id: 'coop-uk', test: (s) => /^633176\d{10,16}$/.test(s) || /coop\.co\.uk/i.test(s) },
  { id: 'marks-spencer', test: (s) => /^982625\d{8,16}$/.test(s) || /marksandspencer\.com/i.test(s) },
  { id: 'costco', test: (s) => /^111\d{9,11}$/.test(s) || /costco\./i.test(s) },
  { id: 'lidl-gb', test: (s) => /lidlplus.*uk|lidl\.co\.uk/i.test(s) },
  { id: 'lidl', test: (s) => /lidlplus|lidl\.(de|eu|com|fr|es|nl)/i.test(s) },
  { id: 'pcoptimum', test: (s) => /^603532\d{10,16}$/.test(s) || /pcoptimum/i.test(s) },
  { id: 'sainsburys', test: (s) => /sainsburys\.co\.uk/i.test(s) },
  { id: 'morrisons', test: (s) => /morrisons\.(com|co\.uk)/i.test(s) },
  { id: 'asda', test: (s) => /asda\.com/i.test(s) },
  { id: 'starbucks', test: (s) => /starbucks\./i.test(s) },
  { id: 'cvs', test: (s) => /cvs\.com/i.test(s) },
  { id: 'walgreens', test: (s) => /walgreens\.com/i.test(s) },
  { id: 'walmart', test: (s) => /walmart\.com/i.test(s) },
  { id: 'chipotle', test: (s) => /chipotle\.com/i.test(s) },
  { id: 'mcdonalds', test: (s) => /mcdonalds\./i.test(s) },
  { id: 'subway', test: (s) => /subway\.com/i.test(s) },
  { id: 'shell', test: (s) => /shell\.(com|co\.uk)/i.test(s) },
  { id: 'uniqlo', test: (s) => /uniqlo\.com/i.test(s) },
  { id: 'aeon', test: (s) => /aeon\./i.test(s) },
  { id: 'matsukiyo', test: (s) => /matsukiyo/i.test(s) },
  { id: 'donki', test: (s) => /donki\.com|majica/i.test(s) },
  { id: 'nitori', test: (s) => /nitori-net\.jp/i.test(s) },
  { id: 'rakuten', test: (s) => /rakuten\.(co\.jp|com)/i.test(s) },
];

/** Return a matching CATALOG brand entry for a scanned card number/payload, or null. */
export function matchCardPrefix(number, rawText = '') {
  const a = String(number || '').trim();
  const b = String(rawText || '').trim();
  for (const rule of PREFIX_RULES) {
    if ((a && rule.test(a)) || (b && rule.test(b))) {
      const entry = CATALOG.find((c) => c.id === rule.id);
      if (entry) return entry;
    }
  }
  return null;
}
