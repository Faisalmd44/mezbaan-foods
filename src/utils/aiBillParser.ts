import { MenuItem } from '../types';

export interface ParsedBillLine {
  menuItem: MenuItem;
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ParsedBillDraft {
  customerName: string;
  paymentMode: 'CASH' | 'UPI' | 'KHATA';
  lines: ParsedBillLine[];
  total: number;
  rawText: string;
}

const WORD_QTY: Record<string, number> = {
  ek: 1, one: 1, a: 1,
  do: 2, two: 2,
  teen: 3, three: 3,
  char: 4, chaar: 4, four: 4,
  paanch: 5, panch: 5, five: 5,
  chhe: 6, six: 6,
  saat: 7, seven: 7,
  aath: 8, eight: 8,
  nau: 9, nine: 9,
  das: 10, ten: 10
};

const STOP_WORDS = new Set([
  'ka', 'ke', 'ki', 'bill', 'invoice', 'banao', 'banado', 'bana', 'do', 'de', 'diya',
  'cash', 'upi', 'online', 'khata', 'udhar', 'mein', 'me', 'add', 'daal', 'dal', 'likh',
  'for', 'and', 'aur', 'or', 'ek', 'with', 'please', 'karo', 'kar', 'se', 'rs', 'rupaye', 'rupee', 'rupees', 'udar', 'udhaar', 'khaata'
]);

export function isBillCommand(text: string): boolean {
  const q = text.toLowerCase();
  return (
    q.includes('bill') ||
    q.includes('invoice') ||
    q.includes('banao') ||
    q.includes('banado') ||
    q.includes('khata') ||
    q.includes('udhar') || q.includes('udar') || q.includes('udhaar') || q.includes('khaata') || q.includes('udar') || q.includes('udhaar') || q.includes('khaata') || q.includes('udar') || q.includes('udhaar') || q.includes('khaata')
  );
}

function extractCustomerName(text: string): string {
  // Match patterns like "zaid ka bill", "rahul ke liye", "for aman"
  const kaMatches = [...text.matchAll(/\b([a-zA-Z]{2,20})\s+(?:ka|ke|ki)\b/gi)];
  for (const m of kaMatches) {
    const word = (m[1] || '').toLowerCase();
    if (word && !STOP_WORDS.has(word)) {
      return m[1].charAt(0).toUpperCase() + m[1].slice(1);
    }
  }
  const forMatch = text.match(/\bfor\s+([a-zA-Z]{2,20})/i);
  if (forMatch && forMatch[1] && !STOP_WORDS.has(forMatch[1].toLowerCase())) {
    return forMatch[1].charAt(0).toUpperCase() + forMatch[1].slice(1);
  }
  return 'Walk-in';
}

export function parseBillCommand(text: string, menuItems: MenuItem[]): ParsedBillDraft | null {
  if (!isBillCommand(text)) return null;
  const lower = text.toLowerCase();

  let paymentMode: 'CASH' | 'UPI' | 'KHATA' = 'CASH';
  if (lower.includes('khata') || lower.includes('khaata') || lower.includes('udhar') || lower.includes('udar') || lower.includes('udhaar')) paymentMode = 'KHATA';
  else if (lower.includes('upi') || lower.includes('online') || lower.includes('gpay') || lower.includes('phonepe')) paymentMode = 'UPI';

  const customerName = extractCustomerName(text);

  // Score menu items by token overlap
  const cleaned = lower.replace(/[^a-z0-9\s]/g, ' ');
  const tokens = cleaned.split(/\s+/).filter(Boolean);

  const matchedMap: Record<number, ParsedBillLine> = {};

  // First try direct substring matches for full menu item names (longest first)
  const sortedMenu = [...menuItems].sort((a, b) => b.name.length - a.name.length);
  let remaining = ' ' + tokens.join(' ') + ' ';

  for (const item of sortedMenu) {
    const itemNameLower = item.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!itemNameLower) continue;
    const regex = new RegExp(`(?:(\\d+|ek|do|teen|char|chaar|paanch|panch|chhe|saat|aath|nau|das)\\s+)?\\b${itemNameLower}\\b`, 'i');
    const m = remaining.match(regex);
    if (m) {
      const qToken = (m[1] || '1').toLowerCase();
      const qty = Number(qToken) || WORD_QTY[qToken] || 1;
      matchedMap[item.id] = {
        menuItem: item,
        qty,
        unitPrice: item.price,
        lineTotal: item.price * qty
      };
      remaining = remaining.replace(m[0], ' ');
    }
  }

  // Fallback: single-word fuzzy matches (burger, pizza, fries, momos, wrap, sandwich, coke, mojito)
  const remTokens = remaining.split(/\s+/).filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  for (let i = 0; i < remTokens.length; i++) {
    const tok = remTokens[i];
    if (/^\d+$/.test(tok) || WORD_QTY[tok]) continue;
    const stem = tok.endsWith('s') && tok.length > 4 ? tok.slice(0, -1) : tok;

    const candidate = menuItems.find((item) => {
      if (matchedMap[item.id]) return false;
      const iname = item.name.toLowerCase();
      return iname.includes(stem);
    });

    if (candidate) {
      // Check previous token for quantity
      const prevTok = i > 0 ? remTokens[i - 1] : '';
      const qty = Number(prevTok) || WORD_QTY[prevTok] || 1;
      matchedMap[candidate.id] = {
        menuItem: candidate,
        qty,
        unitPrice: candidate.price,
        lineTotal: candidate.price * qty
      };
    }
  }

  const lines = Object.values(matchedMap);
  if (lines.length === 0) return null;

  const total = lines.reduce((sum, l) => sum + l.lineTotal, 0);
  return {
    customerName,
    paymentMode,
    lines,
    total,
    rawText: text
  };
}
