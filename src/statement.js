// Works out the numbers a lender looks at first.
import { classify } from './classify.js';

const DAY = 864e5;
export const total = (rows) => rows.reduce((sum, r) => sum + r.amount, 0);

// Puts several statements from one account in order. The same file twice counts once.
export function join(files) {
  const unique = [...new Map(files.filter((f) => f.rows.length).map((f) => [JSON.stringify(f.rows), f])).values()].map(inOrder);
  unique.sort((a, b) => (a.rows[0].day < b.rows[0].day ? -1 : 1));
  for (let i = 1; i < unique.length; ) {
    const before = unique[i - 1].rows, end = before.at(-1).day;
    if (unique[i].rows[0].day < end) throw new Error('These files cover the same dates, so they may be different accounts. Open one account at a time.');
    // Exports often share their first or last day. Lines on it that match exactly are the same line.
    const seen = before.filter((r) => r.day === end).map(key);
    unique[i].rows = unique[i].rows.filter((r) => { const at = r.day === end ? seen.indexOf(key(r)) : -1; if (at >= 0) seen.splice(at, 1); return at < 0; });
    if (unique[i].rows.length) i++; else unique.splice(i, 1);
  }
  return {
    rows: unique.flatMap((f) => f.rows), unread: files.reduce((n, f) => n + f.unread, 0), totalsOff: files.reduce((n, f) => n + (f.totalsOff ?? 0), 0),
    opening: unique[0]?.opening ?? null, closing: unique.at(-1)?.closing ?? null, more: files.some((f) => f.more),
  };
}
const key = (r) => [r.day, r.desc, r.amount, r.worked ? '' : r.balance].join('|');

function inOrder(file) {
  const { rows, opening = null, closing = null } = file;
  // With no balance on each line, work it out from the opening balance, day by day.
  if (opening !== null && rows.every((r) => r.balance === null)) {
    let balance = opening;
    return { ...file, opening, closing, rows: rows.toSorted((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).map((r) => ({ ...r, balance: (balance += r.amount), worked: true })) };
  }
  const reversed = [...rows].reverse();
  const newestFirst = rows[0].day === rows.at(-1).day ? findBreaks(reversed).length < findBreaks(rows).length : rows[0].day > rows.at(-1).day;
  return { ...file, opening, closing, rows: fill(newestFirst ? reversed : rows, opening) };
}

// When only some lines print a balance, the ones between are worked out from their neighbors.
function fill(rows, opening) {
  if (rows.every((r) => r.balance !== null) || rows.every((r) => r.balance === null)) return rows;
  const out = rows.map((r) => ({ ...r }));
  const first = out.findIndex((r) => r.balance !== null);
  let balance = opening ?? out[first].balance - total(out.slice(0, first + 1));
  for (const r of out) {
    if (r.balance === null) Object.assign(r, { balance: balance + r.amount, between: true });
    balance = r.balance;
  }
  return out;
}

export function prepare(file) {
  if (!file.rows.length) throw new Error(file.unread ? 'Found transactions in this file but could not read them.' : 'No transactions found in this file.');
  const { rows, unread, opening, closing } = inOrder(file);
  const sorted = rows.map((r) => ({ ...r, kind: classify(r.desc, r.amount) }));
  markRepeats(sorted);
  return { unread, opening, closing, more: Boolean(file.more), totalsOff: file.totalsOff ?? 0, rows: sorted };
}

// Each balance should equal the one before it plus the transaction. If not, a line was changed or is missing.
// The first line can only be checked when the statement prints an opening balance.
const findBreaks = (rows, opening = null) => rows.filter((r, i) => {
  const before = i ? rows[i - 1].balance : opening;
  return before !== null && r.balance !== null && before + r.amount !== r.balance;
});

const BANK_WORDS = /\b(PPD|CCD|WEB|ACH|CREDIT|DEBIT|DEPOSIT|PMT|PAYMENT|DAILY|WEEKLY|ELECTRONIC|WITHDRAWAL|PREAUTHORIZED|RECURRING|ORIG CO NAME|CO ENTRY DESCR|DES|INDN?)\b|\b(ORIG )?ID ?:.*$/g;

// The name of whoever is on the other side, without the words and numbers banks wrap around it.
export function party(desc) {
  const text = desc.toUpperCase();
  const words = text.replace(BANK_WORDS, ' ').split(/[\s*:/]+/).filter((w) => /[A-Z]{2}/.test(w) && !/\d/.test(w));
  return words.slice(0, 2).join(' ') || text;
}

// Deposits that arrive the same way can be decided together, such as every Zelle payment.
export function payer(desc) {
  const app = desc.toUpperCase().match(/\b(ZELLE|VENMO|PAYPAL|CASH APP|APPLE CASH)\b/);
  return app ? `${app[1]} payments` : party(desc);
}

const PACES = [['Every weekday', 2, 21], ['Twice a week', 5, 104 / 12], ['Weekly', 10, 52 / 12], ['Every two weeks', 20, 26 / 12], ['Monthly', Infinity, 1]];
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
function pace(rows) {
  if (rows.length < 3) return ['Unclear', 0, 0];
  // The middle gap, so a holiday or a missing month doesn't change the answer.
  const gap = middle(rows.slice(1).map((r, n) => daysBetween(rows[n].day, r.day)));
  return PACES.find(([, most]) => gap < most);
}
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

const NOT_AN_ADVANCE = /\b(card|pos|purchase|zelle|venmo|cash app|paypal|payroll|rent|insurance|utilit\w*|electric|water)\b|\b(transfer|xfer)\b/i;
const LEAST = 5000;
// Four or more equal payments at a steady pace, weekly or faster, look like an advance whatever the name says.
// They are marked for a person to check and stay out of the totals until then.
function markRepeats(rows) {
  const costs = Object.groupBy(rows.filter((r) => r.kind === 'cost' && r.amount <= -LEAST && !NOT_AN_ADVANCE.test(r.desc)), (r) => `${party(r.desc)}|${r.amount}`);
  for (const list of Object.values(costs)) {
    const most = pace(list)[1], gaps = list.slice(1).map((r, i) => daysBetween(list[i].day, r.day));
    // Weekends and holidays stretch a daily payment to four or five days, so allow that much.
    const steady = gaps.filter((g) => g > 0 && g <= Math.max(5, most)).length >= gaps.length * 0.9;
    if (list.length >= 4 && most <= 10 && steady) list.forEach((r) => (r.kind = 'check'));
  }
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
    paid: of('advance'), check: of('check'), debt: of('debt'), missed: of('missed'), bounced: of('nsf'),
    average: days.reduce((sum, d) => sum + d.balance, 0) / days.length,
    belowZero: days.filter((d) => d.balance < 0),
  };
}

// Everyone being paid from an advance: how much, how often, and what that takes each month at today's pace.
function findPositions(rows, kind) {
  const end = rows.at(-1).day;
  return Object.entries(Object.groupBy(rows.filter((r) => r.kind === kind), (r) => party(r.desc))).map(([name, payments]) => {
    const [often, most, times] = pace(payments), each = middle(payments.map((p) => -p.amount));
    const active = payments.length < 3 || daysBetween(payments.at(-1).day, end) <= Math.max(7, Math.min(most, 31) * 1.5);
    const funded = rows.filter((r) => r.kind === 'funding' && party(r.desc) === name);
    return { name, payments, often, each, active, paid: -total(payments), monthly: active ? Math.round(each * times) : 0, funded };
  });
}

// Averages use whole months only. A month with a few days in it would pull them down.
const isWhole = (month, first, last) => {
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return !(first.startsWith(month) && Number(first.slice(8)) > 5) && !(last.startsWith(month) && Number(last.slice(8)) < end - 4);
};

export function analyze({ rows, unread, opening = null, closing = null, more = false, totalsOff = 0 }) {
  const days = dailyBalances(rows);
  const months = [...new Set(days.map((d) => d.day.slice(0, 7)))].map((month) => ({
    month, ...summarize(rows.filter((r) => r.day.startsWith(month)), days.filter((d) => d.day.startsWith(month))),
  }));
  const first = rows[0].day, end = rows.at(-1).day;
  const missing = months.filter((m) => !rows.some((r) => r.day.startsWith(m.month))).map((m) => m.month);
  // Statements that run mid-month can lose a whole period without emptying a calendar month:
  // no lines for two weeks, and a balance that doesn't carry over.
  const gaps = findBreaks(rows).filter((r) => !missing.some((m) => rows[rows.indexOf(r) - 1].day < `${m}-31` && r.day > m)).map((r) => ({ from: rows[rows.indexOf(r) - 1].day, to: r.day, row: r })).filter((g) => daysBetween(g.from, g.to) >= 14);
  const absent = gaps.reduce((sum, g) => sum + daysBetween(g.from, g.to), 0) / (365 / 12);
  const all = summarize(rows, days);
  const whole = months.filter((m) => isWhole(m.month, first, end) && !missing.includes(m.month));
  // With no whole month, scale what there is to an average month.
  const perMonth = (pick) => Math.round(whole.length ? whole.reduce((sum, m) => sum + total(pick(m)), 0) / whole.length : (total(pick(all)) / days.length) * (365 / 12));
  const positions = findPositions(rows, 'advance'), monthly = perMonth((m) => m.sales);
  const taken = positions.reduce((sum, p) => sum + p.monthly, 0);
  const last = rows.at(-1).balance;
  return {
    rows, unread, opening, more, totalsOff, days, months, breaks: findBreaks(rows, opening), hasBalance: rows.every((r) => r.balance !== null), worked: rows.some((r) => r.worked),
    // How far the lines are from the ending balance the statement prints.
    gap: closing === null || last === null ? 0 : closing - last,
    missing, gaps,
    // Statements often run from the middle of one month to the next, so count days, not calendar months.
    covered: Math.max(0, Math.round(days.length / (365 / 12) - absent) - missing.length), positions, checks: findPositions(rows, 'check'), all,
    monthly, monthlyMost: monthly + perMonth((m) => m.unsure), taken, holdback: monthly > 0 ? (taken / monthly) * 100 : 0,
  };
}
