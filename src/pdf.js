// Reads transactions out of a text PDF statement using where the words sit on the page.
// Two layouts: a running balance on every line (one signed Amount column, or separate deposit and
// withdrawal columns), or separate sections for deposits and withdrawals with no balance per line.
// Scanned statements have no text to read.
import { readApplication } from './application.js';
import { makeDay, toCents } from './csv.js';

const MONEY = /^[-+]?\s?\(?\$?\s?-?[\d,]*\d\.\d{2}\)?-?$/;
const DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/;
const HEADINGS = { amount: /^amount$/i, in: /^(deposits?|credits?|additions)$/i, out: /^(withdrawals?|debits?|subtractions)$/i, balance: /^balance$/i };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONEY_OUT = /\b(withdrawals?|debits|checks|fees|payments)\b/i;
const MONEY_IN = /\b(deposits|additions|credits)\b/i;

function toLines(items) {
  const lines = [];
  for (const it of items) {
    // Banks print barcodes and form numbers sideways in the margin. Skip anything rotated.
    if (!it.str.trim() || it.transform[1]) continue;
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
  const cents = toCents(text.replace(/[-+]$|^\+/, ''));
  return cents !== null && text.endsWith('-') ? -cents : cents;
};
const textOf = (words) => words.map((w) => w.text).join(' ');

// The last day of the statement: "05/09/2026 to 06/08/2026" or "May 09, 2026 through June 08, 2026".
function findEnd(text) {
  const dates = [...text.matchAll(/\b(\d{1,2})\/\d{1,2}\/(\d{4})\b|\b([A-Z][a-z]{2})[a-z]*\.? \d{1,2} ?, ?(\d{4})\b/g)]
    .map((m) => ({ month: m[1] ? Number(m[1]) : MONTHS.indexOf(m[3].toLowerCase()) + 1, year: Number(m[2] ?? m[4]) }))
    .filter((d) => d.month);
  return dates[1] ?? dates[0] ?? null;
}

// A statement covering Dec 15 to Jan 14 prints 12/20 and 01/05 with no year on either.
function yearFor(month, end, given) {
  if (given) return given.length === 2 ? 2000 + Number(given) : Number(given);
  if (!end) return null;
  return month > end.month ? end.year - 1 : end.year;
}

const near = (head, cell) => Math.min(Math.abs(head.right - cell.right), Math.abs(head.left - cell.left));

export function readPages(pages) {
  const rows = [];
  let columns = null, sign = 0, end = null, unread = 0, opening = null, closing = null;
  for (const items of pages) {
    const lines = toLines(items);
    end ??= findEnd(textOf(lines.slice(0, 12).flatMap((l) => l.words)));
    let last = null;
    for (const { words } of lines) {
      const full = textOf(words);
      const heads = words.flatMap((w) => Object.entries(HEADINGS).filter(([, re]) => re.test(w.text)).map(([key]) => ({ key, left: w.left, right: w.right })));
      const hasDate = words.some((w) => /^date\b/i.test(w.text));
      if (heads.some((h) => h.key === 'balance') && heads.length > 1 && !/\b(beginning|ending|opening|closing)\b/i.test(full)) { columns = heads; sign = 0; last = null; continue; }
      if (hasDate && sign && heads.length === 1 && heads[0].key === 'amount') { columns = heads; last = null; continue; }

      const cells = words.filter((w) => MONEY.test(w.text));
      const edge = full.match(/\b(beginning|opening|ending|closing) balance\b/i)?.[1].toLowerCase();
      if (edge && cells.length && !/daily/i.test(full)) {
        const value = money(cells.at(-1).text);
        if (!/beg|open/.test(edge)) closing = value;
        else if (rows.length && value !== opening) {
          // A second account starts here, such as savings after checking. Mixing the two would be wrong.
          return { rows, unread, opening, closing, more: true };
        } else opening = value;
        last = null;
        continue;
      }
      // A section title, such as "DEPOSITS AND ADDITIONS", says which way its money went.
      if (!cells.length && words.length < 9 && !DATE.test(words[0].text) && full.length < 60 && !columns?.some((h) => h.key === 'balance')) {
        if (/\bdaily\b.*\bbalance\b|\bsummary\b/i.test(full)) { columns = null; sign = 0; last = null; continue; }
        const way = MONEY_OUT.test(full) ? -1 : MONEY_IN.test(full) ? 1 : 0;
        if (way && (!last || words[0].left < last.left - 2)) { sign = way; columns = null; last = null; continue; }
      }
      if (!columns) continue;

      const running = columns.some((h) => h.key === 'balance');
      let at = DATE.test(words[0].text) ? 0 : -1;
      // Check lists put the check number before the date.
      if (at < 0 && !running && cells.length === 1 && !/^total/i.test(full)) at = words.findIndex((w) => DATE.test(w.text));
      const got = {}, used = new Set();
      for (const c of cells) {
        const head = columns.reduce((a, b) => (near(b, c) < near(a, c) ? b : a));
        if (near(head, c) < 45) { got[head.key] = money(c.text); used.add(c); }
      }
      const label = textOf(words.filter((w, i) => i !== at && !used.has(w)));
      if (at < 0) {
        // A line with only words, indented under a transaction, continues its description.
        if (last && !cells.length && words[0].left >= last.left - 2 && words[0].left < last.left + 20) last.row.desc += ` ${label}`;
        else last = null;
        // An amount and a balance with no readable date is a transaction we failed to read.
        if (running && cells.length > 1) unread++;
        continue;
      }
      const date = words[at].text.match(DATE), year = yearFor(Number(date[1]), end, date[3]);
      const day = year && makeDay(year, Number(date[1]), Number(date[2]));
      const amount = !running ? (got.amount === undefined ? null : sign * Math.abs(got.amount))
        : got.amount ?? (got.in !== undefined ? Math.abs(got.in) : got.out !== undefined ? -Math.abs(got.out) : null);
      if (!day || amount === null || (running && got.balance === undefined)) { unread++; last = null; continue; }
      const row = { day, desc: label, amount, balance: running ? got.balance : null };
      rows.push(row);
      last = { row, left: words[at + 1]?.left ?? 0 };
    }
  }
  return { rows, unread, opening, closing };
}

// Returns an application, or a statement's transactions with the text from the top of its first page.
export async function readPDF(pdfjs, data) {
  let doc;
  try { doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise; } catch (error) {
    throw new Error(error.name === 'PasswordException' ? 'This PDF needs a password. Save a copy without one and open that.' : "This file isn't a PDF that can be read.");
  }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push((await (await doc.getPage(n)).getTextContent()).items);
  if (!pages.some((p) => p.some((i) => i.str.trim()))) throw new Error('This PDF is a scan, so there is no text to read. Try the CSV export from the bank.');
  const lines = pages.map((items) => toLines(items).map((l) => l.words.map((w, i) => (i ? (w.left - l.words[i - 1].right > 9 ? '\t' : ' ') : '') + w.text).join('')));
  const statement = readPages(pages);
  const application = statement.rows.length ? null : readApplication(lines.flat());
  return application ? { application } : { ...statement, top: lines[0].slice(0, 25).join('\n') };
}
