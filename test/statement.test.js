import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readCSV, toCents } from '../src/csv.js';
import { readPages, readPDF } from '../src/pdf.js';
import { analyze, prepare, total } from '../src/statement.js';
import { classify } from '../src/classify.js';
import { suggest } from '../src/claude.js';

const sample = (name) => new URL(`../samples/${name}`, import.meta.url);
const csv = (name) => readCSV(readFileSync(sample(name), 'utf8'));
const pdf = (name) => readPDF(pdfjs, new Uint8Array(readFileSync(sample(name))));
const answers = JSON.parse(readFileSync(sample('answers.json')));
const cafe = () => analyze(prepare(csv('cafe.csv')));

for (const [pdfName, csvName] of [['cafe-one-column.pdf', 'cafe.csv'], ['cafe-two-column.pdf', 'cafe.csv'], ['shop-over-new-year.pdf', 'shop.csv']]) {
  test(`${pdfName} reads the same as its CSV, line for line`, async () => {
    const got = await pdf(pdfName);
    assert.deepEqual(got.rows, csv(csvName).rows);
    assert.equal(got.unread, 0);
  });
}

test('deposits, average balance and days below zero match the answer key', () => {
  const a = cafe();
  for (const m of a.months) assert.equal(total(m.deposits), answers.cafe.months[m.month].deposits);
  assert.ok(Math.abs(a.all.average - answers.cafe.average) < 1e-6);
  assert.equal(a.all.belowZero.length, answers.cafe.below_zero);
});

test('the rules are right whenever they answer, and say unsure otherwise', () => {
  for (const name of ['cafe', 'shop']) {
    prepare(csv(`${name}.csv`)).rows.forEach((r, i) => {
      if (r.kind !== 'unsure') assert.equal(r.kind, answers[name].kinds[i], r.desc);
    });
  }
});

test('unsure deposits never count as sales', () => {
  const { all } = cafe();
  assert.equal(all.unsure.length, 5);
  assert.equal(total(all.sales) + total(all.funding) + total(all.notsale) + total(all.unsure), total(all.deposits));
});

test('finds both advances and how often they are paid', () => {
  assert.deepEqual(cafe().advances.map((a) => [a.name, a.often]), [['NORTHPEAK CAPITAL', 'Every weekday'], ['SWIFTWELL FUNDING', 'Weekly']]);
});

test('one changed deposit is caught, and an untouched file is clean', () => {
  assert.equal(cafe().breaks.length, 0);
  const { breaks } = analyze(prepare(csv('cafe-tampered.csv')));
  assert.equal(breaks.length, 1);
  assert.match(breaks[0].desc, /SQUARE/);
});

test('a missing line is caught', () => {
  const { rows } = csv('cafe.csv');
  assert.equal(analyze(prepare({ rows: rows.toSpliced(50, 1), unread: 0 })).breaks.length, 1);
});

test('files listed newest first give the same numbers', () => {
  const { rows } = csv('cafe.csv');
  const a = analyze(prepare({ rows: rows.toReversed(), unread: 0 }));
  assert.equal(a.breaks.length, 0);
  assert.equal(total(a.all.sales), total(cafe().all.sales));
});

test('a single day listed newest first is not mistaken for tampering', () => {
  const { rows } = csv('cafe.csv');
  const oneDay = rows.filter((r) => r.day === '2026-09-04').toReversed();
  assert.ok(oneDay.length > 2);
  assert.equal(analyze(prepare({ rows: oneDay, unread: 0 })).breaks.length, 0);
});

test('look-alike names are not lenders or owners', () => {
  assert.equal(classify('MEMBER FDIC MOBILE DEPOSIT', 100), 'unsure');
  assert.equal(classify('MEMBER CONTRIBUTION R LENOX', 100), 'notsale');
  assert.equal(classify('CAPITAL ONE CARD PAYMENT', -100), 'cost');
  assert.equal(classify('ADVANCE AUTO PARTS 4471', -100), 'cost');
  assert.equal(classify('SQUARE LOANS DISBURSEMENT', 100), 'funding');
});

test('money is read in every common format', () => {
  assert.deepEqual(['$1,234.56', '(12.00)', '-0.10', '', 'n/a'].map(toCents), [123456, -1200, -10, null, null]);
});

test('dates that do not exist are reported, not used', () => {
  const got = readCSV('Date,Description,Amount,Balance\n25/11/2026,X,5,5\n02/31/2026,Y,5,10\n03/03/2026,Z,5,15');
  assert.deepEqual([got.rows.length, got.unread], [1, 2]);
});

test('a PDF row with its date and description joined is still read', () => {
  const at = (str, x, y, width) => ({ str, width, transform: [1, 0, 0, 1, x, y] });
  const head = [at('Date', 48, 700, 20), at('Amount', 435, 700, 40), at('Balance', 520, 700, 40)];
  const { rows } = readPages([[...head, at('01/02/2026 STRIPE PAYOUT', 48, 680, 150), at('5.00', 455, 680, 20), at('100.00', 530, 680, 30)]]);
  assert.deepEqual(rows, [{ day: '2026-01-02', desc: 'STRIPE PAYOUT', amount: 500, balance: 10000 }]);
  const { unread } = readPages([[...head, at('MISPRINTED LINE', 110, 680, 90), at('5.00', 455, 680, 20), at('100.00', 530, 680, 30)]]);
  assert.equal(unread, 1);
});

test('every source file parses', async () => {
  for (const f of ['app', 'classify', 'claude', 'csv', 'pdf', 'statement']) {
    execFileSync(process.execPath, ['--check', fileURLToPath(new URL(`../src/${f}.js`, import.meta.url))]);
  }
});

test('files that cannot be used explain why', () => {
  assert.throws(() => readCSV('a,b\n1,2'), /needs Date/);
  assert.throws(() => prepare({ rows: [], unread: 0 }), /No transactions/);
});

test('a bad answer from Claude becomes unsure, never a guess', async () => {
  const deposits = [{ desc: 'A', amount: 100 }, { desc: 'B', amount: 200 }, { desc: 'C', amount: 300 }];
  const got = await suggest(deposits, async () => ({ deposits: [{ id: 0, kind: 'sale', reason: 'ok' }, { id: 1, kind: 'approve loan', reason: 'x' }] }));
  assert.deepEqual(got.map((g) => g.kind), ['sale', 'unsure', 'unsure']);
});

test('Claude is sent descriptions and amounts only', async () => {
  let sent;
  await suggest([{ desc: 'A', amount: 100, balance: 999999, day: '2026-01-01' }], async (_, prompt) => { sent = JSON.parse(prompt); return { deposits: [] }; });
  assert.deepEqual(sent, [{ id: 0, description: 'A', dollars: 1 }]);
});
