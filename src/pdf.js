// Reads transactions out of a text PDF statement using where the words sit on the page.
// Handles one signed Amount column, or separate deposit and withdrawal columns, dates with
// or without a year, and descriptions that wrap. Scanned statements have no text to read.
import { makeDay, toCents } from './csv.js';

const MONEY = /^-?\(?\$?-?[\d,]*\d\.\d{2}\)?-?$/;
const DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/;
const HEADINGS = { amount: /^amount$/i, in: /^(deposits?|credits?)$/i, out: /^(withdrawals?|debits?)$/i, balance: /^balance$/i };

function toLines(items) {
  const lines = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const y = it.transform[5];
    let line = lines.find((l) => Math.abs(l.y - y) < 2.5);
    if (!line) lines.push((line = { y, words: [] }));
    const text = it.str.trim(), left = it.transform[4], right = left + it.width;
    // Some PDFs store the date and description as one piece of text.
    const joined = text.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+(\S.*)$/);
    if (joined) {
      const split = left + (it.width * (text.length - joined[2].length)) / text.length;
      line.words.push({ text: joined[1], left, right: split }, { text: joined[2], left: split, right });
    } else line.words.push({ text, left, right });
  }
  lines.forEach((l) => l.words.sort((a, b) => a.left - b.left));
  return lines.sort((a, b) => b.y - a.y);
}

const money = (text) => {
  const cents = toCents(text.replace(/-$/, ''));
  return cents !== null && text.endsWith('-') ? -cents : cents;
};

// A statement covering Dec 15 to Jan 14 prints 12/20 and 01/05 with no year on either.
function yearFor(month, period, given) {
  if (given) return given.length === 2 ? 2000 + Number(given) : Number(given);
  if (!period) return null;
  return month < period.startMonth ? period.endYear : period.startYear;
}

function findPeriod(text) {
  const dates = [...text.matchAll(/(\d{1,2})\/\d{1,2}\/(\d{4})/g)];
  if (dates.length < 2) return null;
  return { startMonth: Number(dates[0][1]), startYear: Number(dates[0][2]), endYear: Number(dates[1][2]) };
}

export function readPages(pages) {
  const rows = [];
  let columns = null, period = null, unread = 0;
  for (const items of pages) {
    const lines = toLines(items);
    period ??= findPeriod(lines.slice(0, 12).map((l) => l.words.map((w) => w.text).join(' ')).join(' '));
    let last = null;
    for (const { words } of lines) {
      const heads = Object.entries(HEADINGS).flatMap(([key, re]) => words.filter((w) => re.test(w.text)).map((w) => ({ key, right: w.right })));
      if (heads.some((h) => h.key === 'balance') && heads.length > 1) { columns = heads; last = null; continue; }
      if (!columns) continue;
      const date = words[0].text.match(DATE);
      const cells = words.filter((w) => MONEY.test(w.text));
      const label = words.filter((w, i) => !(i === 0 && date) && !MONEY.test(w.text)).map((w) => w.text).join(' ');
      if (!date) {
        // A line with only words, indented under a transaction, continues its description.
        if (last && !cells.length && words[0].left >= last.descLeft - 2 && words[0].left < last.descLeft + 20) last.row.desc += ` ${label}`;
        else last = null;
        // An amount and a balance with no readable date is a transaction we failed to read.
        if (cells.length > 1) unread++;
        continue;
      }
      const year = yearFor(Number(date[1]), period, date[3]);
      const day = year && makeDay(year, Number(date[1]), Number(date[2]));
      const got = {};
      for (const c of cells) got[columns.reduce((a, b) => (Math.abs(b.right - c.right) < Math.abs(a.right - c.right) ? b : a)).key] = money(c.text);
      const amount = got.amount ?? (got.in !== undefined ? Math.abs(got.in) : got.out !== undefined ? -Math.abs(got.out) : null);
      if (!day || amount === null || got.balance === undefined) { unread++; last = null; continue; }
      const row = { day, desc: label, amount, balance: got.balance };
      rows.push(row);
      last = { row, descLeft: words[1]?.left ?? 0 };
    }
  }
  return { rows, unread };
}

export async function readPDF(pdfjs, data) {
  const doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push((await (await doc.getPage(n)).getTextContent()).items);
  if (!pages.some((p) => p.some((i) => i.str.trim()))) throw new Error('This PDF is a scan, so there is no text to read. Try the CSV export from the bank.');
  return readPages(pages);
}
