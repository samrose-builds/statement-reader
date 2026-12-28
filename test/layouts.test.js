// Made-up statements laid out the way each bank prints them: [left, height, width, text] for every piece of text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readCSV } from '../src/csv.js';
import { readPages } from '../src/pdf.js';
import { analyze, join, prepare, total } from '../src/statement.js';

const layouts = JSON.parse(readFileSync(new URL('layouts.json', import.meta.url)));
const pages = (bank) => layouts[bank].map((page) => page.map(([x, y, width, str]) => ({ str, width, transform: [1, 0, 0, 1, x, y] })));
const read = (raw) => analyze(prepare(join([raw])));

// Transactions, money in, money out.
const expected = {
  'Bank of America': [7, 2120000, -108000], 'Wells Fargo': [5, 2125000, -90000], Truist: [4, 2120000, -100000], Mercury: [3, 2120000, -90000], TD: [5, 2120000, -106400],
  'Capital One': [2, 120000, -90000], 'US Bank': [3, 2120000, -90000], PNC: [3, 2120000, -90000], 'Chase business': [4, 2120000, -100000],
};
for (const [bank, [lines, moneyIn, moneyOut]] of Object.entries(expected)) {
  test(`${bank}: every line is read and nothing is flagged`, () => {
    const a = read(readPages(pages(bank)));
    assert.deepEqual([a.rows.length, total(a.rows.filter((r) => r.amount > 0)), total(a.rows.filter((r) => r.amount < 0))], [lines, moneyIn, moneyOut]);
    assert.deepEqual([a.unread, a.breaks.length, a.gap, a.totalsOff], [0, 0, 0, 0]);
    assert.ok(a.rows.every((r) => r.day.startsWith('2026-07')));
  });
}

const edit = (bank, from, to) => pages(bank).map((page) => page.map((i) => (i.str === from ? { ...i, str: to } : i)));

test('a raised deposit shows even when the bank prints one balance a day', () => {
  assert.equal(read(readPages(edit('Wells Fargo', '1,200.00', '3,200.00'))).breaks.length, 1);
});

test('two edits that cancel out still miss the printed section totals', () => {
  const both = edit('Chase business', '$1,200.00', '$3,200.00').map((page) => page.map((i) => (i.str === '$900.00' ? { ...i, str: '$2,900.00' } : i)));
  const a = read(readPages(both));
  assert.equal(a.gap, 0);
  assert.ok(a.totalsOff > 0);
});

test('CSV: lines cut from the end, failed payments and shared days', () => {
  const bofa = (rows) => `Description,,Summary Amt.\nBeginning balance as of 07/01/2026,,"1,000.00"\nEnding balance as of 07/31/2026,,"1,300.00"\n\nDate,Description,Amount,Running Bal.\n07/01/2026,Beginning balance as of 07/01/2026,,"1,000.00"\n${rows}`;
  const line = '07/02/2026,STRIPE,"700.00","1,700.00"\n';
  assert.equal(read(readCSV(bofa(`${line}07/20/2026,NORTHPEAK CAPITAL,"-400.00","1,300.00"\n`))).gap, 0);
  assert.equal(read(readCSV(bofa(line))).gap, -40000);
  assert.equal(readCSV('Date (UTC),Description,Amount,Status\n07-02-2026,X,5,Sent\n07-03-2026,X,9000,Failed\n').rows.length, 1);
  const a = readCSV('Date,Description,Amount\n07/30/2026,RENT,-5\n07/31/2026,STRIPE,12\n'), b = readCSV('Date,Description,Amount\n07/31/2026,STRIPE,12\n08/02/2026,STRIPE,9\n');
  assert.equal(total(join([a, b]).rows.filter((r) => r.amount > 0)), 2100);
});

test('the period printed at the top of every page is not taken for a transaction', () => {
  const at = (str, x, y) => ({ str, width: str.length * 5, transform: [1, 0, 0, 1, x, y] });
  const page = (day, balance) => [at('May 09, 2026 through June 08, 2026', 300, 740), at('DATE', 40, 700), at('AMOUNT', 400, 700), at('BALANCE', 500, 700), at(day, 40, 680), at('X', 100, 680), at('5.00', 405, 680), at(balance, 505, 680)];
  const { rows, unread } = readPages([page('05/10', '105.00'), page('05/11', '110.00')]);
  assert.deepEqual([rows.length, unread], [2, 0]);
});

test('a one-day file inside another, a continued check list and subtotals cause no trouble', () => {
  const file = (rows) => readCSV(`Date,Description,Amount\n${rows}`);
  assert.equal(join([file('07/30/2026,A,1\n07/31/2026,B,2\n'), file('07/31/2026,B,2\n'), file('08/02/2026,C,3\n')]).rows.length, 3);
  const at = (str, x, y) => ({ str, width: str.length * 5, transform: [1, 0, 0, 1, x, y] });
  const top = [at('07/31/2026', 400, 740), at('Checks (continued)', 40, 700)];
  const pair = readPages([[...top, at('Date', 40, 690), at('Amount', 150, 690), at('Date', 300, 690), at('Amount', 410, 690), at('07/08', 40, 680), at('100.00', 150, 680), at('07/09', 300, 680), at('64.00', 410, 680)]]);
  assert.equal(pair.rows.length, 2);
  const card = (y) => [at('07/08', 40, y), at('SHOP', 100, y), at('10.00', 405, y), at('Subtotal', 40, y - 10), at('$10.00', 400, y - 10)];
  const sub = readPages([[...top, at('Date', 40, 690), at('Amount', 400, 690), ...card(680), ...card(660), at('Total', 40, 640), at('$20.00', 400, 640)]]);
  assert.deepEqual([sub.rows.length, sub.totalsOff], [2, 0]);
});

test('a section that runs onto the next page under the same title is one section', () => {
  const at = (str, x, y) => ({ str, width: str.length * 5, transform: [1, 0, 0, 1, x, y] });
  const page = (day, rest = []) => [at('07/31/2026', 400, 740), at('Deposits and Additions', 40, 700), at('Date', 40, 690), at('Amount', 400, 690), at(day, 40, 680), at('X', 100, 680), at('10.00', 405, 680), ...rest];
  const got = readPages([page('07/02'), page('07/03', [at('Total Deposits and Additions', 40, 660), at('$20.00', 400, 660)])]);
  assert.deepEqual([got.rows.length, got.totalsOff], [2, 0]);
});
