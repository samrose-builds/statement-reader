// Works out the numbers a lender looks at first.
import { classify } from './classify.js';

const DAY = 864e5;
export const total = (rows) => rows.reduce((sum, r) => sum + r.amount, 0);

// Puts several statements from one account in order. The same file twice counts once.
export function join(files) {
  const unique = [...new Map(files.filter((f) => f.rows.length).map((f) => [JSON.stringify(f.rows), f])).values()].map(inOrder);
  unique.sort((a, b) => (a.rows[0].day < b.rows[0].day ? -1 : 1));
  if (unique.some((f, i) => i && f.rows[0].day < unique[i - 1].rows.at(-1).day)) throw new Error('These files cover the same dates, so they may be different accounts. Open one account at a time.');
  return { rows: unique.flatMap((f) => f.rows), unread: files.reduce((n, f) => n + f.unread, 0), opening: unique[0]?.opening ?? null, closing: unique.at(-1)?.closing ?? null, more: files.some((f) => f.more) };
}

function inOrder(file) {
  const { rows, opening = null, closing = null } = file;
  // With no balance on each line, work it out from the opening balance, day by day.
  if (rows[0].balance === null && opening !== null) {
    let balance = opening;
    return { ...file, opening, closing, rows: rows.toSorted((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).map((r) => ({ ...r, balance: (balance += r.amount), worked: true })) };
  }
  const reversed = [...rows].reverse();
  const newestFirst = rows[0].day === rows.at(-1).day ? findBreaks(reversed).length < findBreaks(rows).length : rows[0].day > rows.at(-1).day;
  return { ...file, opening, closing, rows: newestFirst ? reversed : rows };
}

export function prepare(file) {
  if (!file.rows.length) throw new Error(file.unread ? 'Found transactions in this file but could not read them.' : 'No transactions found in this file.');
  const { rows, unread, opening, closing } = inOrder(file);
  return { unread, opening, closing, more: Boolean(file.more), rows: rows.map((r) => ({ ...r, kind: classify(r.desc, r.amount) })) };
}

// Each balance should equal the one before it plus the transaction. If not, a line was changed or is missing.
// The first line can only be checked when the statement prints an opening balance.
const findBreaks = (rows, opening = null) => rows.filter((r, i) => {
  const before = i ? rows[i - 1].balance : opening;
  return before !== null && r.balance !== null && before + r.amount !== r.balance;
});

// Deposits that arrive the same way can be decided together, such as every Zelle payment.
export function payer(desc) {
  const text = desc.toUpperCase();
  const app = text.match(/\b(ZELLE|VENMO|PAYPAL|CASH APP|APPLE CASH)\b/);
  if (app) return `${app[1]} payments`;
  const words = text.replace(/\b(PPD|CCD|WEB|ACH|CREDIT|DEPOSIT|ORIG CO NAME)\b|ID:.*$/g, ' ').split(/[\s*:]+/).filter((w) => /[A-Z]{2}/.test(w) && !/\d/.test(w));
  return words.slice(0, 2).join(' ') || text;
}

export function groups(rows) {
  const found = Object.entries(Object.groupBy(rows, (r) => payer(r.desc))).map(([name, list]) => ({ name, list }));
  return found.filter((g) => g.list.length > 1).sort((a, b) => b.list.length - a.list.length);
}

function dailyBalances(rows) {
  const closing = new Map(rows.map((r) => [r.day, r.balance]));
  const days = [];
  let balance;
  for (let t = Date.parse(rows[0].day); t <= Date.parse(rows.at(-1).day); t += DAY) {
    const day = new Date(t).toISOString().slice(0, 10);
    balance = closing.get(day) ?? balance;
    days.push({ day, balance });
  }
  return days;
}

function summarize(rows, days) {
  const of = (kind) => rows.filter((r) => r.kind === kind);
  return {
    deposits: rows.filter((r) => r.amount > 0),
    sales: of('sale'), funding: of('funding'), notsale: of('notsale'), unsure: of('unsure'),
    paid: of('advance'), bounced: of('nsf'),
    average: days.reduce((sum, d) => sum + d.balance, 0) / days.length,
    belowZero: days.filter((d) => d.balance < 0),
  };
}

function findAdvances(rows) {
  const lenders = new Map();
  for (const r of rows.filter((x) => x.kind === 'advance')) {
    const name = r.desc.split(/\s+/).slice(0, 2).join(' ');
    lenders.set(name, [...(lenders.get(name) ?? []), r]);
  }
  return [...lenders].map(([name, payments]) => {
    const gap = (Date.parse(payments.at(-1).day) - Date.parse(payments[0].day)) / DAY / (payments.length - 1);
    const often = payments.length < 3 ? 'Unclear' : gap < 2 ? 'Every weekday' : gap < 8 ? 'Weekly' : 'Monthly';
    return { name, payments, often, paid: -total(payments), each: -total(payments) / payments.length };
  });
}

export function analyze({ rows, unread, opening = null, closing = null, more = false }) {
  const days = dailyBalances(rows);
  const months = [...new Set(days.map((d) => d.day.slice(0, 7)))].map((month) => ({
    month, ...summarize(rows.filter((r) => r.day.startsWith(month)), days.filter((d) => d.day.startsWith(month))),
  }));
  const last = rows.at(-1).balance;
  return {
    rows, unread, opening, more, days, months, breaks: findBreaks(rows, opening), hasBalance: rows.every((r) => r.balance !== null), worked: rows.some((r) => r.worked),
    // How far the lines are from the ending balance the statement prints.
    gap: closing === null || last === null ? 0 : closing - last,
    advances: findAdvances(rows), all: summarize(rows, days),
  };
}
