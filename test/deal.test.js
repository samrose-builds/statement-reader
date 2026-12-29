import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readApplication } from '../src/application.js';
import { checkDeal, dealRecord, draftReply } from '../src/deal.js';
import { readEmail } from '../src/eml.js';
import { readPDF } from '../src/pdf.js';
import { analyze, join, prepare } from '../src/statement.js';

const file = (name) => new URL(`../samples/deals/${name}`, import.meta.url);
const answers = JSON.parse(readFileSync(file('answers.json')));

async function open(name) {
  const email = readEmail(new Uint8Array(readFileSync(file(`${name}.eml`))));
  const parts = await Promise.all(email.files.map(async (f) => ({ name: f.name, ...(await readPDF(pdfjs, f.data)) })));
  const { application } = parts.find((p) => p.application), statements = parts.filter((p) => p.rows?.length);
  const result = analyze(prepare(join(statements)));
  return { email, application, result, findings: checkDeal(application, result, statements) };
}

for (const [name, expected] of Object.entries(answers)) {
  test(`${name}: finds ${expected.join(', ') || 'nothing wrong'}`, async () => {
    const { findings } = await open(name);
    assert.deepEqual(findings.filter((f) => f.ok === false).map((f) => f.id).sort(), expected);
    // Everything that is wrong comes with a question for the broker.
    for (const f of findings) assert.equal(Boolean(f.ask), f.ok === false, f.id);
  });
}

test('the sample deal reads the email, the application and the numbers', async () => {
  const { email, application, result, findings } = await open('harbor-street-cafe');
  assert.deepEqual([email.from, email.files.length], ['Priya Nair', 4]);
  assert.match(email.text, /three months/);
  assert.deepEqual(application, { name: 'Harbor Street Cafe LLC', dba: 'Harbor Street Cafe', state: 'GA', owner: 'Dana Whitlock', monthly: 6200000, requested: 2500000, funders: [], unnamed: false, signed: false });
  assert.deepEqual(result.positions.map((p) => [p.often, p.each]), [['Every weekday', 18900], ['Weekly', 61500]]);
  const reply = draftReply(application, findings, email.from);
  assert.match(reply, /^Hi Priya,/);
  assert.match(reply, /\$189 every weekday to Northpeak Capital and \$615 weekly to Swiftwell Funding/);
});

test('private identity fields never leave the reader', async () => {
  const { application, result, findings } = await open('harbor-street-cafe');
  const record = JSON.stringify([application, dealRecord(application, findings, result, null)]);
  assert.doesNotMatch(record, /000-00|01\/01\/1980|00-0000000/);
});

test('a field that is missing is reported as missing, not guessed', () => {
  const got = readApplication(['Legal business name: Juniper Lane LLC State: TX', 'Gross annual sales: $1,200,000', 'SSN: 000-00-0000']);
  assert.deepEqual([got.monthly, got.funders, got.requested, got.signed], [10000000, null, null, false]);
  assert.equal(readApplication(['Hello there', 'State: TX']), null);
});

test('emails with encoded names and text are read', () => {
  const raw = ['From: =?utf-8?B?Sm9zw6k=?= <j@example.com>', 'Subject: =?utf-8?Q?New_deal=21?=', 'Content-Type: multipart/mixed; boundary="x"', '', '--x', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Caf=C3=A9 deal=', ' attached', '--x', 'Content-Type: application/pdf; name="a b.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERg==', '--x--', ''].join('\r\n');
  const got = readEmail(new TextEncoder().encode(raw));
  assert.deepEqual([got.from, got.subject, got.text, got.files[0].name, new TextDecoder().decode(got.files[0].data)], ['José', 'New deal!', 'Café deal attached', 'a b.pdf', '%PDF']);
});

test('forwarded emails, encoded file names and HTML-only text are read', () => {
  const raw = ['From: a', 'Content-Type: multipart/mixed; boundary=x', '', '--x', 'Content-Type: text/html', '', '<p>Hello<br>there</p>', '--x', 'Content-Type: message/rfc822', '', 'From: b', 'Content-Type: application/pdf; name=inside.pdf', '', 'PDF', '--x', 'Content-Type: application/pdf', "Content-Disposition: attachment; filename*=UTF-8\'\'May%20statement.pdf", '', 'PDF', '--x--'].join('\r\n');
  const got = readEmail(new TextEncoder().encode(raw));
  assert.deepEqual([got.text, got.files.map((f) => f.name)], ['Hello\nthere', ['inside.pdf', 'May statement.pdf']]);
});

test('an application that says yes to advances without naming them is quoted correctly', async () => {
  const { result } = await open('clean');
  const app = readApplication(['Legal business name: X LLC\tState: California', 'Average monthly sales: $38,000', 'Current advances: Yes\tWith whom: ']);
  const by = Object.fromEntries(checkDeal(app, result, [{ name: 'a.csv' }]).map((f) => [f.id, f]));
  assert.equal(by.advances.says, 'Yes, but not who');
  assert.match(by.advances.ask, /says there are current advances but not who/);
  assert.deepEqual([by.months.ok, by.name.ok], [false, null]);
});

test('three statements that run from mid-month to mid-month count as three', () => {
  const rows = Array.from({ length: 46 }, (_, i) => ({ day: new Date(Date.UTC(2026, 7, 10 + i * 2)).toISOString().slice(0, 10), desc: 'SQUARE INC DEPOSIT', amount: 100000, balance: null }));
  const app = { name: 'X', funders: [], monthly: 1500000, state: 'TX', signed: true };
  assert.equal(checkDeal(app, analyze(prepare({ rows, unread: 0 })), []).find((f) => f.id === 'months').ok, true);
});

const lines = ['Legal business name: Harbor LLC', 'State: CA', 'Owner name: Ann'];
const app = (...more) => readApplication([...lines, ...more]);

test('a blank answer does not borrow the next label on its line', () => {
  assert.equal(app('Signature:\tDate: 12/01/2026').signed, false);
  assert.equal(app('Signature:\tDana Whitlock\tDate: 12/01/2026').signed, true);
  assert.equal(app('Monthly sales: $').monthly, null);
  assert.equal(app('Monthly sales: $50,000').monthly, 5000000);
});

test('advances count as named whenever a name is given', () => {
  for (const [said, funders, unnamed] of [['Yes, OnDeck', ['OnDeck'], false], ['Yosemite Funding', ['Yosemite Funding'], false], ['Yes', [], true], ['No', [], false]]) {
    const got = app(`Current advances: ${said}`);
    assert.deepEqual([got.funders, got.unnamed], [funders, unnamed], said);
  }
  assert.equal(app('x').funders, null);
});

const paid = (...names) => names.flatMap((desc) => [1, 8, 15, 22].map((d) => ({ day: `2026-09-${String(d).padStart(2, '0')}`, desc, amount: -20000, balance: null }))).sort((a, b) => (a.day < b.day ? -1 : 1));
const advances = (funders, ...names) => checkDeal({ ...app('x'), funders, monthly: null }, analyze(prepare({ rows: paid(...names), unread: 0 })), [{ name: 'a.csv' }])[0];

test('a listed funder answers for one advance, not every one that shares its first word', () => {
  assert.equal(advances(['National Funding'], 'NATIONAL FUNDING ACH', 'NATIONAL ADVANCE CAPITAL').ok, false);
  assert.equal(advances(['National Funding', 'National Advance'], 'NATIONAL FUNDING ACH', 'NATIONAL ADVANCE CAPITAL').ok, true);
  assert.equal(advances(['Kapitus Servicing'], 'KAPITUS ADVANCE').ok, true);
});

function daily(from, to, start) {
  const rows = [];
  for (let t = Date.parse(from), balance = start; t <= Date.parse(to); t += 864e5) rows.push({ day: new Date(t).toISOString().slice(0, 10), desc: 'STRIPE PAYOUT', amount: 100, balance: (balance += 100) });
  return { name: from, rows, unread: 0, top: 'Harbor LLC' };
}

test('a statement missing from the middle of a month is asked for, not called tampering', () => {
  const parts = [daily('2026-07-15', '2026-08-14', 0), daily('2026-09-15', '2026-10-14', 90000)];
  const result = analyze(prepare(join(parts))), found = Object.fromEntries(checkDeal(app('x'), result, parts).map((f) => [f.id, f]));
  assert.equal(result.covered, 2);
  assert.match(found.months.ask, /August 14 to September 15/);
  assert.equal(found.balances.ok, true);
  // A long quiet stretch whose balance carries over is just quiet.
  assert.equal(analyze(prepare(join([parts[0], daily('2026-09-15', '2026-10-14', 3100)]))).gaps.length, 0);
});

const mail = (text) => readEmail(new TextEncoder().encode(text.replace(/\n/g, '\r\n')));
const attached = (headers) => mail(`From: a\nContent-Type: multipart/mixed; boundary="Q"\n\n--Q\n\nhello\n\nthere\n--Q\n${headers}\nContent-Transfer-Encoding: base64\n\nJVBERi0=\n--Q--\n`);

test('emails keep accented names, long file names and files with no name', () => {
  assert.equal(mail('From: =?utf-8?Q?Jos=C3=A9?= Smith <a@example.com>\n\nhi').from, 'José Smith');
  assert.equal(mail('From: =?windows-1252?Q?Jos=E9?= =?windows-1252?Q?_Smith?= <a@example.com>\n\nhi').from, 'José Smith');
  const long = attached('Content-Type: application/pdf\nContent-Disposition: attachment; filename*0="Harbor Street ";\n filename*1="September.pdf"');
  assert.equal(long.text, 'hello\r\n\r\nthere');
  assert.deepEqual(long.files.map((f) => [f.name, String.fromCharCode(...f.data)]), [['Harbor Street September.pdf', '%PDF-']]);
  assert.deepEqual(attached("Content-Type: application/pdf\nContent-Disposition: attachment; filename*0*=utf-8''Caf%C3%A9%20;\n filename*1*=May.pdf").files.map((f) => f.name), ['Café May.pdf']);
  assert.deepEqual(attached('Content-Type: application/pdf').files.map((f) => f.name), ['Attachment 1.pdf']);
});
