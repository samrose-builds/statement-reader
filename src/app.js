// The page: the sums on the left, and on the right the statement itself, marked with a highlighter color for each kind of money.
import { readCSV } from './csv.js';
import { readPDF } from './pdf.js';
import { analyze, groups, join, payer, prepare, total } from './statement.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (cents, digits = 0) => (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const date = (day, options) => new Date(`${day}T12:00`).toLocaleDateString('en-US', options);
const tidy = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const LABELS = { sale: 'Sale', funding: 'Lender money', notsale: 'Not a sale', unsure: 'To decide', advance: 'Advance payment', nsf: 'Bounced payment', cost: 'Expense' };
const CHOICES = ['sale', 'funding', 'notsale', 'unsure'];

let statement, result, views, owner, suggestions = {}, current = 'all', undo = null;

function buildViews() {
  const { all, rows, breaks, advances, months } = result;
  return {
    all: ['All transactions', rows],
    deposits: ['All deposits', all.deposits],
    sale: ['Real sales', all.sales],
    funding: ['Money from lenders', all.funding],
    notsale: ['Transfers, refunds and other money', all.notsale],
    unsure: ['Deposits to decide', all.unsure],
    paid: ['Advance payments', all.paid],
    bounced: ['Bounced payment fees', all.bounced],
    below: ['Transactions that left the balance below zero', rows.filter((r) => r.balance < 0)],
    breaks: ["Lines where the balance doesn't add up", breaks],
    ...Object.fromEntries(advances.map((a, i) => [`advance${i}`, [`${tidy(a.name)} payments`, a.payments]])),
    ...Object.fromEntries(months.map((m) => [m.month, [`${date(`${m.month}-15`, { month: 'long', year: 'numeric' })} sales`, m.sales]])),
  };
}

// The pen color doubles as the key: the same mark is on the sum and on the lines it came from.
const PENS = ['funding', 'notsale', 'unsure', 'advance'];
const pen = (kind, text) => (PENS.includes(kind) ? `<mark class="${kind}">${text}</mark>` : text);
const line = (view, label, value, style = '') =>
  `<button class="l ${style}" data-v="${view}" aria-pressed="${current === view}"><span>${label}</span><span>${value}</span></button>`;
const fact = (label, value, style = '') => `<div class="l ${style}"><span>${label}</span><span>${value}</span></div>`;

function drawSums() {
  const { all, months, advances, breaks, days, unread, hasBalance, worked, gap, opening, more } = result;
  const sales = total(all.sales);
  const share = sales > 0 ? (-total(all.paid) / sales) * 100 : 0;
  const lowest = Math.min(...days.map((d) => d.balance));
  $('sheet').innerHTML = [
    breaks.length ? `<p class="warn">${plural(breaks.length, 'balance')} ${breaks.length === 1 ? "doesn't" : "don't"} add up. The file may have been changed, or lines are missing. <button class="link" data-v="breaks">Show</button></p>` : '',
    gap && !breaks.length ? `<p class="warn">The lines come to ${usd(Math.abs(gap), 2)} ${gap > 0 ? 'less' : 'more'} than the ending balance printed on the statement. Something was changed, or lines are missing.</p>` : '',
    '<h2>Sales</h2>',
    line('deposits', 'All deposits', usd(total(all.deposits))),
    line('funding', pen('funding', 'Borrowed from lenders'), usd(-total(all.funding))),
    line('notsale', pen('notsale', 'Transfers and refunds'), usd(-total(all.notsale))),
    all.unsure.length ? line('unsure', pen('unsure', `${plural(all.unsure.length, 'deposit')} to decide`), usd(-total(all.unsure))) : '',
    line('sale', 'Real sales', usd(sales), 'total'),
    fact('A month, on average', usd(sales / months.length), 'soft'),
    total(all.unsure) > sales ? '<p class="note tight">Too low until you sort the yellow deposits. <button class="link" data-v="unsure">Sort them</button></p>' : '',
    '<h2>Advances being paid back</h2>',
    ...(advances.length
      ? [...advances.map((a, i) => line(`advance${i}`, `${pen('advance', esc(tidy(a.name)))}<br><small>${a.often}, about ${usd(a.each)}</small>`, usd(a.paid))),
        line('paid', 'Share of real sales', `${share.toFixed(1)}%`)]
      : [fact('None found', '', 'soft')]),
    '<h2>Balance</h2>',
    ...(hasBalance ? [fact('Daily average', usd(all.average)), fact('Lowest day', usd(lowest), lowest < 0 ? 'red' : ''), line('below', 'Days that ended below zero', all.belowZero.length)] : []),
    line('bounced', 'Bounced payment fees', all.bounced.length),
    `<h2>By month</h2><table><tr><th></th><th>Sales</th>${hasBalance ? '<th>Average balance</th>' : ''}</tr>`,
    ...months.map((m) => `<tr><td>${date(`${m.month}-15`, { month: 'short', year: 'numeric' })}</td><td><button class="link" data-v="${m.month}">${usd(total(m.sales))}</button></td>${hasBalance ? `<td>${usd(m.average)}</td>` : ''}</tr>`),
    '</table>',
    breaks.length || gap ? '' : `<p class="note">${checked({ hasBalance, worked, opening })}</p>`,
    more ? '<p class="note"><b>This PDF holds more than one account.</b> Only the first one was read.</p>' : '',
    unread ? `<p class="warn">${plural(unread, 'line')} could not be read and ${unread === 1 ? 'was' : 'were'} left out.</p>` : '',
  ].join('');
}

function checked({ hasBalance, worked, opening }) {
  if (!hasBalance) return "This file has no balances, so there's no way to tell if it was changed.";
  if (worked) return "This statement doesn't print a balance on each line. These were worked out from its opening balance.";
  return `Every balance follows from the line before it.${opening === null ? ' The first line has nothing before it to check against.' : ''}`;
}

function margin(r, i) {
  if (!r.amount || (r.amount < 0 && r.kind !== 'advance' && !r.changed)) return ['cost', 'unsure'].includes(r.kind) ? '' : LABELS[r.kind];
  const options = (r.amount < 0 ? ['advance', 'cost'] : CHOICES).map((k) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${LABELS[k]}</option>`).join('');
  const select = `<select id="kind${i}" data-row="${i}" aria-label="Count ${esc(r.desc)} as" class="${r.changed ? 'changed' : r.kind === 'unsure' ? 'todo' : ''}">${options}</select>`;
  const tip = r.kind === 'unsure' && suggestions[r.desc];
  if (!tip) return select;
  return `${select}<div class="tip">Claude: ${esc(tip.reason)}${tip.kind === 'unsure' ? '' : `<button class="use" data-use="${i}">Count as ${LABELS[tip.kind].toLowerCase()}</button>`}</div>`;
}

// One choice for every deposit that came in the same way. Each line can still be changed on its own.
const drawGroups = (list) => `<article class="page"><header><h3>Sort these together</h3></header><table class="groups"><tbody>${list.map((g) =>
  `<tr><td>${esc(g.name === g.name.toUpperCase() ? tidy(g.name) : tidy(g.name.split(' payments')[0]) + ' payments')}</td><td>${plural(g.list.length, 'deposit')}</td><td>${usd(total(g.list))}</td><td><select data-group="${esc(g.name)}" class="todo" aria-label="Count all ${esc(g.name)} as"><option value="">Count all as...</option>${CHOICES.slice(0, 3).map((k) => `<option value="${k}">${LABELS[k]}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></article>`;

function drawPages() {
  const [title, rows] = views[current];
  const wrong = new Set(result.breaks), place = new Map(result.rows.map((r, i) => [r, i]));
  $('rt').textContent = title;
  $('rs').textContent = plural(rows.length, 'line') + (current === 'all' ? '' : `, ${usd(total(rows), 2)}`);
  $('bar').hidden = current === 'all';
  $('undo').hidden = !undo;
  if (undo) $('undo').firstElementChild.textContent = undo.text;
  const months = Object.entries(Object.groupBy(rows, (r) => r.day.slice(0, 7)));
  const together = current === 'unsure' ? groups(rows) : [];
  $('pages').innerHTML = (together.length ? drawGroups(together) : '') + (months.map(([month, list], n) => `<article class="page">
    <header><h3>${esc(owner)}</h3><span>${date(`${month}-15`, { month: 'long', year: 'numeric' })}</span></header>
    <table><thead><tr><th>Date</th><th>Description</th><th>Withdrawals</th><th>Deposits</th><th>Balance</th><th>Counted as</th></tr></thead><tbody>${list.map((r) => {
      const i = place.get(r), amount = pen(r.kind, usd(Math.abs(r.amount), 2).slice(1));
      const balance = r.balance === null ? '' : usd(r.balance, 2).replace('$', '');
      const note = wrong.has(r) ? `<div class="tip red">Should be ${usd((i ? result.rows[i - 1].balance : result.opening) + r.amount, 2)}</div>` : '';
      return `<tr><td>${date(r.day, { month: '2-digit', day: '2-digit' })}</td><td>${pen(r.kind, esc(r.desc))}</td><td>${r.amount < 0 ? amount : ''}</td><td>${r.amount < 0 ? '' : amount}</td><td class="${r.balance !== null && r.balance < 0 ? 'red' : ''}">${wrong.has(r) ? `<span class="ring">${balance}</span>` : balance}</td><td>${margin(r, i)}${note}</td></tr>`;
    }).join('')}</tbody></table><footer>Page ${n + 1} of ${months.length}</footer></article>`).join('') || `<article class="page">${current === 'unsure' ? 'Every deposit has been sorted.' : 'No lines here.'}</article>`);
}

function draw() {
  result = analyze(statement);
  views = buildViews();
  if (!views[current]) current = 'all';
  drawSums(); drawPages();
}

function say(text, style = '') { $('who').textContent = text; $('who').className = style; }

function open(raw, name, tips = {}, title = name) {
  statement = prepare(raw);
  owner = title;
  suggestions = tips;
  current = 'all';
  undo = null;
  say(name);
  draw();
}

async function read(file) {
  if (!/\.pdf$/i.test(file.name)) return readCSV(await file.text());
  // Loading the worker as a normal module keeps PDFs working where a page isn't allowed to start workers.
  const [pdfjs, worker] = await Promise.all([import('../vendor/pdf.min.mjs'), import('../vendor/pdf.worker.min.mjs')]);
  globalThis.pdfjsWorker = worker;
  return readPDF(pdfjs, new Uint8Array(await file.arrayBuffer()));
}

async function openFiles(files, name = files.length === 1 ? files[0].name : `${files.length} files`) {
  say(`Reading ${name}`, 'busy');
  try {
    const parts = [];
    for (const file of files) {
      try {
        const part = await read(file);
        if (!part.rows.length) prepare(part);
        parts.push(part);
      } catch (error) { throw new Error(files.length > 1 ? `${file.name}: ${error.message}` : error.message); }
    }
    open(join(parts), name);
  } catch (error) { say(`${error.message} Still showing the last file.`, 'bad'); }
}

function count(i, kind) {
  undo = null;
  Object.assign(statement.rows[i], { kind, changed: true });
  draw();
  $(`kind${i}`)?.focus({ preventScroll: true });
}

function countGroup(name, kind) {
  const list = statement.rows.filter((r) => r.kind === 'unsure' && r.amount > 0 && payer(r.desc) === name);
  undo = { list, text: `${plural(list.length, 'deposit')} counted as ${LABELS[kind].toLowerCase()}.` };
  list.forEach((r) => Object.assign(r, { kind, changed: true }));
  draw();
  $('back').focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const use = e.target.closest('[data-use]');
  if (use) return count(Number(use.dataset.use), suggestions[statement.rows[use.dataset.use].desc].kind);
  const view = e.target.closest('[data-v]')?.dataset.v;
  if (!view) return;
  current = current === view ? 'all' : view;
  draw();
  document.querySelector(`[data-v="${view}"]`)?.focus({ preventScroll: true });
  const main = document.querySelector('main');
  if (matchMedia('(max-width:1000px)').matches) main.scrollIntoView();
  else if (main.getBoundingClientRect().top < 0) scrollTo(0, 0);
});
$('all').onclick = () => { current = 'all'; draw(); };
$('back').onclick = () => { undo.list.forEach((r) => Object.assign(r, { kind: 'unsure', changed: false })); undo = null; draw(); };
$('pages').onchange = (e) => {
  if (e.target.dataset.group && e.target.value) return countGroup(e.target.dataset.group, e.target.value);
  if (e.target.dataset.row) count(Number(e.target.dataset.row), e.target.value);
};
$('file').onchange = (e) => { const files = [...e.target.files]; if (files.length) openFiles(files); e.target.value = ''; };

const get = async (path) => { const r = await fetch(new URL(`../samples/${path}`, import.meta.url)); if (!r.ok) throw new Error('The sample file did not load.'); return r; };
const tips = async () => (await get('suggestions.json')).json();
const sample = async (file, name) => { try { open(readCSV(await (await get(file)).text()), name, await tips(), 'Harbor Street Cafe LLC'); } catch (error) { say(error.message, 'bad'); } };
$('pdf').onclick = async () => { try { openFiles([new File([await (await get('cafe-two-column.pdf')).blob()], 'cafe-two-column.pdf')], 'Sample: the same cafe, read from a PDF'); } catch (error) { say(error.message, 'bad'); } };
$('edited').onclick = () => sample('cafe-tampered.csv', 'Sample: the same cafe, with one deposit raised by $2,000');
await sample('cafe.csv', 'Sample: a made-up cafe, September to November 2026');
