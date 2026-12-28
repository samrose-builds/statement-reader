// Reads transactions out of a text PDF statement using where the words sit on the page.
// Two layouts: a running balance on every line (one signed Amount column, or separate deposit and
// withdrawal columns), or separate sections for deposits and withdrawals with no balance per line.
// Scanned statements have no text to read.
import { readApplication } from './application.js';
import { makeDay, toCents } from './csv.js';

const MONEY = /^[-+]?\s?\(?\$?\s?-?[\d,]*\d\.\d{2}\)?-?$/;
const DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/;
const HEADINGS = {
  amount: /^amount$/i, balance: /^((end of day|ending|running|account|available) )?(daily )?balance$/i,
  in: /^(deposits?|credits?|additions|money in)(\s*[/&]\s*(deposits?|credits?|additions))?$/i,
  out: /^(withdrawals?|debits?|subtractions|money out|payments)(\s*[/&]\s*(withdrawals?|debits?|subtractions))?$/i,
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONEY_OUT = /\b(withdrawals?|debits|checks|fees|payments)\b/i;
const MONEY_IN = /\b(deposits|additions|credits)\b/i;

// "Jul 2" or "Jul 02, 2026" at the start of a line, but not "May 12 invoice" inside a description with no amount.
const NAMED = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:, ?(\d{4}))?(?=$|\s)(.*)$/i;

function tidyWords(words) {
  const out = [];
  for (const w of words) {
    const before = out.at(-1), close = before && w.left - before.right < 14;
    // A minus or dollar sign can be its own piece of text, and so can the month of a date.
    if (close && /^[-+]?\s?\$?$/.test(before.text) && MONEY.test(w.text)) out[out.length - 1] = { text: before.text.replace(/\s/g, '') + w.text, left: before.left, right: w.right };
    else if (close && out.length === 1 && /^\d{1,2},?$/.test(w.text) && MONTHS.includes(before.text.slice(0, 3).toLowerCase()) && /^[A-Za-z]{3,9}\.?$/.test(before.text)) {
      out[0] = { text: `${MONTHS.indexOf(before.text.slice(0, 3).toLowerCase()) + 1}/${parseInt(w.text, 10)}`, left: before.left, right: w.right };
    } else out.push(w);
  }
  return out;
}

function toLines(items) {
  const lines = [];
  for (const it of items) {
    // Banks print barcodes and form numbers sideways in the margin. Skip anything rotated.
    if (!it.str.trim() || it.transform[1]) continue;
    const y = it.transform[5];
    let line = lines.find((l) => Math.abs(l.y - y) < 2.5);
    if (!line) lines.push((line = { y, words: [] }));
    // Dashes stand in for minus signs, and some banks write dates as "Jul 2".
    const text = it.str.trim().replace(/[\u2012-\u2015\u2212]/g, '-').replace(/^= ?(?=[-$\d])/, '').replace(NAMED, (_, month, day, year, rest) => `${MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1}/${day}${year ? `/${year}` : ''}${rest}`), left = it.transform[4], right = left + it.width;
    // Some PDFs store the date and description as one piece of text.
    const joined = text.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+(\S.*)$/);
    if (joined) {
      const split = left + (it.width * (text.length - joined[2].length)) / text.length;
      line.words.push({ text: joined[1], left, right: split }, { text: joined[2], left: split, right });
    } else line.words.push({ text, left, right });
  }
  lines.forEach((l) => { l.words = tidyWords(l.words.sort((a, b) => a.left - b.left)); });
  return lines.sort((a, b) => b.y - a.y);
}

const money = (text) => {
  const cents = toCents(text.replace(/[-+]$|^\+/, ''));
  return cents !== null && text.endsWith('-') ? -cents : cents;
};
const textOf = (words) => words.map((w) => w.text).join(' ');

// The last day of the statement: "05/09/2026 to 06/08/2026" or "May 09, 2026 through June 08, 2026".
function findEnd(text) {
  const dates = [...text.matchAll(/\b(\d{1,2})\/\d{1,2}\/(\d{4})\b|\b([A-Z][a-z]{2})[a-z]*\.? \d{1,2} ?,? ?(\d{4})\b/g)]
    .map((m) => ({ month: m[1] ? Number(m[1]) : MONTHS.indexOf(m[3].toLowerCase()) + 1, year: Number(m[2] ?? m[4]) }))
    .filter((d) => d.month);
  return dates.sort((a, b) => b.year - a.year || b.month - a.month)[0] ?? null;
}

// A statement covering Dec 15 to Jan 14 prints 12/20 and 01/05 with no year on either.
function yearFor(month, end, given) {
  if (given) return given.length === 2 ? 2000 + Number(given) : Number(given);
  if (!end) return null;
  return month > end.month ? end.year - 1 : end.year;
}

const near = (head, cell) => Math.min(Math.abs(head.right - cell.right), Math.abs(head.left - cell.left));

const DATE_HEAD = /^((posting|posted|transaction|trans\.?|effective) )?date\b/i;
const EDGE = /\b(beginning|opening|ending|closing) balance\b|(?:^|\byour )(previous|new) balance\b/i;

// Where the first phrase of a line ends: the first wide gap.
function phrase(words) {
  const stop = words.findIndex((w, i) => i && w.left - words[i - 1].right > 14);
  return textOf(stop < 0 ? words : words.slice(0, stop)).slice(0, 60);
}

export function readPages(pages) {
  const rows = [];
  let columns = null, sign = 0, end = null, unread = 0, opening = null, closing = null, section = null, totalsOff = 0;
  for (const items of pages) {
    const lines = toLines(items);
    end ??= findEnd(textOf(lines.slice(0, 12).flatMap((l) => l.words)));
    let last = null;
    for (const [n, { words }] of lines.entries()) {
      const full = textOf(words), cells = words.filter((w) => MONEY.test(w.text));
      const running = Boolean(columns?.some((h) => h.key === 'balance'));

      // Column names. Some banks print "Date" on the line above or below the rest.
      const heads = cells.length ? [] : words.flatMap((w) => Object.entries(HEADINGS).filter(([, re]) => re.test(w.text.replace(/\s*\(.*\)$/, ''))).map(([key]) => ({ key, text: w.text, left: w.left, right: w.right })));
      if (heads.length) {
        const hasDate = [lines[n - 1], lines[n], lines[n + 1]].some((l) => l && !l.words.some((w) => MONEY.test(w.text)) && l.words.some((w) => DATE_HEAD.test(w.text)));
        const amounts = heads.filter((h) => h.key === 'amount');
        if (hasDate && heads.some((h) => h.key === 'balance') && heads.some((h) => h.key !== 'balance')) { columns = heads; sign = 0; section = null; last = null; continue; }
        if (hasDate && sign && amounts.length && amounts.length === heads.length) { columns = heads; last = null; continue; }
      }

      const edge = DATE.test(words[0].text) ? textOf(words.slice(1)).match(/^(beginning|opening|ending|closing) balance\b/i) : full.match(EDGE);
      if (edge && cells.length && !/daily/i.test(full)) {
        const value = money(cells[0].text);
        if (/ending|closing|new/i.test(edge[0])) closing = value;
        else if (rows.length && value !== opening) {
          // A second account starts here, such as savings after checking. Mixing the two would be wrong.
          return { rows, unread, opening, closing, more: true, totalsOff };
        } else opening = value;
        last = null;
        continue;
      }

      // A section title, such as "DEPOSITS AND ADDITIONS", says which way its money went.
      const title = phrase(words);
      if (!cells.length && !DATE.test(words[0].text) && title.split(' ').length < 9 && !running) {
        if (/\bdaily\b.*\bbalances?\b|\bsummary\b/i.test(title)) { columns = null; sign = 0; section = null; last = null; continue; }
        const way = MONEY_OUT.test(title) ? -1 : MONEY_IN.test(title) ? 1 : 0;
        if (way && (!last || words[0].left < last.left - 2)) {
          // The same title on the next page carries on the same section, until its total has been printed.
          const name = title.replace(/\W*continued\W*/i, '').toLowerCase();
          if (!section || section.done || (section.name !== name && !/continued/i.test(full))) section = { sum: 0, name };
          sign = way; columns = null; last = null; continue;
        }
      }
      if (!columns) continue;

      // Each section prints its own total, which has to match the lines above it.
      if (/^(sub)?totals?\b/i.test(full)) {
        if (/^totals?\b/i.test(full) && !running && section && cells.length === 1 && Math.abs(money(cells[0].text)) !== Math.abs(section.sum)) totalsOff++;
        if (/^totals?\b/i.test(full) && section) section.done = true;
        last = null;
        continue;
      }

      // Checks are often listed two or three to a line.
      const dates = words.filter((w) => DATE.test(w.text));
      if (!running && columns.length > 1) {
        cells.forEach((cell, k) => {
          const found = dates[k]?.text.match(DATE), day = found && dayFrom(found, end);
          if (!day) { unread++; return; }
          const amount = sign * Math.abs(money(cell.text));
          rows.push({ day, desc: 'Check', amount, balance: null });
          section.sum += amount;
        });
        continue;
      }

      let at = DATE.test(words[0].text) ? 0 : -1;
      // Check lists put the check number before the date.
      if (at < 0 && cells.length === 1 && !running) at = words.findIndex((w) => DATE.test(w.text));
      const got = {}, used = new Set();
      for (const c of cells) {
        const head = columns.reduce((a, b) => (near(b, c) < near(a, c) ? b : a));
        if (near(head, c) < 45) { got[head.key] = money(c.text); used.add(c); }
      }
      const label = textOf(words.filter((w, i) => i !== at && !used.has(w)));
      // Statements with an "End of day balance" print each date once and leave it blank on the lines below.
      const same = at < 0 && last && got.amount !== undefined && columns.some((h) => /^end of day/i.test(h.text)) ? last.row.day : null;
      if (at < 0 && !same) {
        // A line with only words, indented under a transaction, continues its description.
        if (last && !cells.length && words[0].left >= last.left - 2 && words[0].left < last.left + 20) last.row.desc += ` ${label}`;
        else last = null;
        // An amount and a balance with no readable date is a transaction we failed to read.
        if (running && cells.length > 1) unread++;
        continue;
      }
      const day = same ?? dayFrom(words[at].text.match(DATE), end);
      const amount = !running ? (got.amount === undefined ? null : sign * Math.abs(got.amount))
        : got.amount ?? (got.in !== undefined ? Math.abs(got.in) : got.out !== undefined ? -Math.abs(got.out) : null);
      // "May 09, 2026 through June 08, 2026" at the top of a page is not a transaction.
      if (!cells.length && /^\d{1,2}\/\d{1,2}(\/\d{4})?( ?-| (through|to|thru)\b)/i.test(full)) { last = null; continue; }
      if (!day || amount === null) { unread++; last = null; continue; }
      // Some banks print the balance only on the last line of each day.
      const row = { day, desc: label, amount, balance: running ? got.balance ?? null : null };
      if (section) section.sum += amount;
      rows.push(row);
      last = { row, left: same ? words[0].left : words[at + 1]?.left ?? 0 };
    }
  }
  return { rows, unread, opening, closing, totalsOff };
}

function dayFrom(found, end) {
  const year = yearFor(Number(found[1]), end, found[3]);
  return year && makeDay(year, Number(found[1]), Number(found[2]));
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
