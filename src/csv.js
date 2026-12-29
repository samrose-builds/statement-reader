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
    // Only a quote at the start of a cell opens one, so 12" in a description is just text.
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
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
  if (!/\d/.test(text) || !Number.isFinite(number)) return null;
  return Math.round((/^\(.*\)$/.test(text) ? -number : number) * 100);
}

// Returns YYYY-MM-DD, or null for a date that doesn't exist, such as month 25 in a day-first export.
export function makeDay(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}

export function toDay(value) {
  const text = String(value ?? '').trim();
  const us = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/);
  if (us) return makeDay(Number(us[3].padStart(4, '20')), Number(us[1]), Number(us[2]));
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? makeDay(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null;
}

// The names banks use for each column.
const COLUMNS = {
  date: ['date', 'posting date', 'posted date', 'post date', 'transaction date', 'booking date', 'date (utc)'],
  desc: ['description', 'transaction description', 'full description', 'bank description', 'payee', 'details', 'name', 'memo'],
  amount: ['amount', 'transaction amount', 'amount (usd)', 'debit/credit'],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'credit amount', 'amount credit'],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'debit amount', 'amount debit'],
  type: ['transaction type', 'credit debit indicator', 'credit/debit'],
  balance: ['balance', 'running bal.', 'running balance', 'available balance', 'account balance', 'account running balance'],
  status: ['status'],
};

function findColumns(row) {
  const names = row.map((h) => h.trim().toLowerCase());
  return Object.fromEntries(Object.entries(COLUMNS).map(([key, options]) => [key, names.indexOf(options.find((o) => names.includes(o)))]));
}

export function readCSV(text) {
  const table = parseCSV(text.replace(/^\uFEFF/, ''));
  // Some banks print a short summary above the column names.
  const top = table.slice(0, 25).findIndex((r) => { const c = findColumns(r); return c.date >= 0 && c.desc >= 0 && (c.amount >= 0 || c.credit >= 0 || c.debit >= 0); });
  let at = findColumns(table[top] ?? []), body = table.slice(top + 1);
  // Wells Fargo exports have no column names: date, amount, a star, check number, description.
  if (top < 0 && table[0]?.length === 5 && toDay(table[0][0]) && toCents(table[0][1]) !== null) at = { ...at, date: 0, amount: 1, desc: 4 };
  else if (top < 0) throw new Error("Couldn't find the transactions in this file. It needs a date, a description and an amount for each one.");
  const names = (table[top] ?? []).map((h) => h.trim().toLowerCase());
  if (at.balance < 0 && names.includes('category') && names.includes('post date')) throw new Error('This is a credit card file, so it has no deposits to sort. Open the checking account instead.');

  const rows = [];
  let unread = 0, opening = null;
  // A summary above the lines may state the ending balance, which shows if lines were cut from the end.
  const ending = table.slice(0, Math.max(top, 0)).find((c) => /^(ending|closing) balance/i.test(c[0].trim()));
  const closing = ending ? toCents(ending.findLast((c) => toCents(c) !== null)) : null;
  for (const r of body) {
    // Payments that never went through aren't transactions.
    if (/^(failed|cancell?ed|pending|declined|blocked)/i.test(r[at.status]?.trim() ?? '')) continue;
    const day = toDay(r[at.date]), balance = at.balance < 0 ? null : toCents(r[at.balance]);
    let amount = at.amount < 0 ? null : toCents(r[at.amount]);
    if (at.amount < 0) {
      const credit = toCents(r[at.credit]), debit = toCents(r[at.debit]);
      if (credit !== null || debit !== null) amount = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
    } else if (amount !== null && /^debit/i.test(r[at.type]?.trim() ?? '')) amount = -Math.abs(amount);
    // Some exports start with a line that only states the opening balance.
    if (amount === null && balance !== null && /^(beginning|opening) balance/i.test(r[at.desc]?.trim() ?? '')) { opening = balance; continue; }
    if (day === null || amount === null || (at.balance >= 0 && balance === null)) unread++;
    else rows.push({ day, desc: (r[at.desc] ?? '').trim(), amount, balance });
  }
  return { rows, unread, opening, closing };
}
