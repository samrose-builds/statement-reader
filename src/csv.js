// Turns a bank's CSV export into transactions. Amounts are whole cents, so totals never drift.

export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function toCents(value) {
  const text = String(value ?? '').trim();
  const number = Number(text.replace(/[$,()\s]/g, ''));
  if (!text || !Number.isFinite(number)) return null;
  return Math.round((/^\(.*\)$/.test(text) ? -number : number) * 100);
}

// Returns YYYY-MM-DD, or null for a date that doesn't exist, such as month 25 in a day-first export.
export function makeDay(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}

export function toDay(value) {
  const text = String(value ?? '').trim();
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return makeDay(Number(us[3]), Number(us[1]), Number(us[2]));
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? makeDay(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null;
}

const COLUMNS = {
  date: ['date', 'posting date', 'transaction date'],
  desc: ['description'],
  amount: ['amount'],
  balance: ['balance'],
};

export function readCSV(text) {
  const [head = [], ...body] = parseCSV(text.replace(/^\uFEFF/, ''));
  const names = head.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, options]) => [k, names.findIndex((n) => options.includes(n))]));
  if (Object.values(at).some((i) => i < 0)) throw new Error('This file needs Date, Description, Amount and Balance columns.');
  const rows = [];
  let unread = 0;
  for (const r of body) {
    const day = toDay(r[at.date]), amount = toCents(r[at.amount]), balance = toCents(r[at.balance]);
    if (day === null || amount === null || balance === null) unread++;
    else rows.push({ day, desc: (r[at.desc] ?? '').trim(), amount, balance });
  }
  return { rows, unread };
}
