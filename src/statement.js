// Works out the numbers a lender looks at first.
import { classify } from './classify.js';

const DAY = 864e5;
export const total = (rows) => rows.reduce((sum, r) => sum + r.amount, 0);

export function prepare({ rows, unread }) {
  if (!rows.length) throw new Error('No transactions found in this file.');
  const reversed = [...rows].reverse();
  const newestFirst = rows[0].day === rows.at(-1).day ? findBreaks(reversed).length < findBreaks(rows).length : rows[0].day > rows.at(-1).day;
  const ordered = newestFirst ? reversed : rows;
  return { unread, rows: ordered.map((r) => ({ ...r, kind: classify(r.desc, r.amount) })) };
}

// Each balance should equal the one before it plus the transaction. If not, a line was changed or is missing.
// The first line has nothing before it, so a change there can't be seen.
const findBreaks = (rows) => rows.filter((r, i) => i && rows[i - 1].balance + r.amount !== r.balance);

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

export function analyze({ rows, unread }) {
  const days = dailyBalances(rows);
  const months = [...new Set(days.map((d) => d.day.slice(0, 7)))].map((month) => ({
    month, ...summarize(rows.filter((r) => r.day.startsWith(month)), days.filter((d) => d.day.startsWith(month))),
  }));
  return { rows, unread, days, months, breaks: findBreaks(rows), advances: findAdvances(rows), all: summarize(rows, days) };
}
