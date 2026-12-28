// The page: the sums on the left, and on the right the statement itself, marked with a highlighter color for each kind of money.
import { readCSV } from './csv.js';
import { readPDF } from './pdf.js';
import { analyze, prepare, total } from './statement.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (cents, digits = 0) => (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const date = (day, options) => new Date(`${day}T12:00`).toLocaleDateString('en-US', options);
const tidy = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const LABELS = { sale: 'Sale', funding: 'Lender money', notsale: 'Not a sale', unsure: 'To decide', advance: 'Advance payment', nsf: 'Bounced payment', cost: 'Expense' };
const CHOICES = ['sale', 'funding', 'notsale', 'unsure'];

let statement, result, views, owner, suggestions = {}, current = 'all';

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
  const { all, months, advances, breaks, days, unread } = result;
  const sales = total(all.sales);
  const share = sales > 0 ? (-total(all.paid) / sales) * 100 : 0;
  const lowest = Math.min(...days.map((d) => d.balance));
  $('sheet').innerHTML = [
    breaks.length ? `<p class="warn">${plural(breaks.length, 'balance')} ${breaks.length === 1 ? "doesn't" : "don't"} add up. The file may have been changed, or lines are missing. <button class="link" data-v="breaks">Show</button></p>` : '',
    '<h2>Sales</h2>',
    line('deposits', 'All deposits', usd(total(all.deposits))),
    line('funding', pen('funding', 'Borrowed from lenders'), usd(-total(all.funding))),
    line('notsale', pen('notsale', 'Transfers and refunds'), usd(-total(all.notsale))),
    all.unsure.length ? line('unsure', pen('unsure', `${plural(all.unsure.length, 'deposit')} to decide`), usd(-total(all.unsure))) : '',
    line('sale', 'Real sales', usd(sales), 'total'),
    fact('A month, on average', usd(sales / months.length), 'soft'),
    '<h2>Advances being paid back</h2>',
    ...(advances.length
      ? [...advances.map((a, i) => line(`advance${i}`, `${pen('advance', esc(tidy(a.name)))}<br><small>${a.often}, about ${usd(a.each)}</small>`, usd(a.paid))),
        line('paid', 'Share of real sales', `${share.toFixed(1)}%`)]
      : [fact('None found', '', 'soft')]),
    '<h2>Balance</h2>',
    fact('Daily average', usd(all.average)),
    fact('Lowest day', usd(lowest), lowest < 0 ? 'red' : ''),
    line('below', 'Days that ended below zero', all.belowZero.length),
    line('bounced', 'Bounced payment fees', all.bounced.length),
    '<h2>By month</h2><table><tr><th></th><th>Sales</th><th>Average balance</th></tr>',
    ...months.map((m) => `<tr><td>${date(`${m.month}-15`, { month: 'long' })}</td><td><button class="link" data-v="${m.month}">${usd(total(m.sales))}</button></td><td>${usd(m.average)}</td></tr>`),
    '</table>',
    breaks.length ? '' : '<p class="note">Every balance follows from the line before it. The first line has nothing before it to check against.</p>',
    unread ? `<p class="warn">${plural(unread, 'line')} could not be read and ${unread === 1 ? 'was' : 'were'} left out.</p>` : '',
  ].join('');
}

function margin(r, i) {
  if (r.amount <= 0) return r.kind === 'cost' ? '' : LABELS[r.kind];
  const options = CHOICES.map((k) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${LABELS[k]}</option>`).join('');
  const select = `<select id="kind${i}" data-row="${i}" aria-label="Count ${esc(r.desc)} as" class="${r.changed ? 'changed' : r.kind === 'unsure' ? 'todo' : ''}">${options}</select>`;
  const tip = r.kind === 'unsure' && suggestions[r.desc];
  if (!tip) return select;
  return `${select}<div class="tip">Claude: ${esc(tip.reason)}${tip.kind === 'unsure' ? '' : `<button class="use" data-use="${i}">Count as ${LABELS[tip.kind].toLowerCase()}</button>`}</div>`;
}

function drawPages() {
  const [title, rows] = views[current];
  const wrong = new Set(result.breaks), place = new Map(result.rows.map((r, i) => [r, i]));
  $('rt').textContent = title;
  $('rs').textContent = plural(rows.length, 'line') + (current === 'all' ? '' : `, ${usd(total(rows), 2)}`);
  $('bar').hidden = current === 'all';
  const months = Object.entries(Object.groupBy(rows, (r) => r.day.slice(0, 7)));
  $('pages').innerHTML = months.map(([month, list], n) => `<article class="page">
    <header><h3>${esc(owner)}</h3><span>${date(`${month}-15`, { month: 'long', year: 'numeric' })}</span></header>
    <table><thead><tr><th>Date</th><th>Description</th><th>Withdrawals</th><th>Deposits</th><th>Balance</th><th>Counted as</th></tr></thead><tbody>${list.map((r) => {
      const i = place.get(r), amount = pen(r.kind, usd(Math.abs(r.amount), 2).slice(1));
      const balance = usd(r.balance, 2).replace('$', '');
      const note = wrong.has(r) ? `<div class="tip red">Should be ${usd(result.rows[i - 1].balance + r.amount, 2)}</div>` : '';
      return `<tr><td>${date(r.day, { month: '2-digit', day: '2-digit' })}</td><td>${pen(r.kind, esc(r.desc))}</td><td>${r.amount < 0 ? amount : ''}</td><td>${r.amount < 0 ? '' : amount}</td><td class="${r.balance < 0 ? 'red' : ''}">${wrong.has(r) ? `<span class="ring">${balance}</span>` : balance}</td><td>${margin(r, i)}${note}</td></tr>`;
    }).join('')}</tbody></table><footer>Page ${n + 1} of ${months.length}</footer></article>`).join('') || '<article class="page">No lines here.</article>';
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
  say(name);
  draw();
}

async function openFile(file) {
  say(`Reading ${file.name}`, 'busy');
  try {
    if (!/\.pdf$/i.test(file.name)) return open(readCSV(await file.text()), file.name);
    const pdfjs = await import('../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
    open(await readPDF(pdfjs, new Uint8Array(await file.arrayBuffer())), file.name);
  } catch (error) { say(`${error.message} Still showing the last file.`, 'bad'); }
}

function count(i, kind) {
  Object.assign(statement.rows[i], { kind, changed: true });
  draw();
  $(`kind${i}`)?.focus({ preventScroll: true });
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
$('pages').onchange = (e) => { if (e.target.dataset.row) count(Number(e.target.dataset.row), e.target.value); };
$('file').onchange = (e) => { const [file] = e.target.files; if (file) openFile(file); e.target.value = ''; };

const get = async (path) => { const r = await fetch(new URL(`../samples/${path}`, import.meta.url)); if (!r.ok) throw new Error('The sample file did not load.'); return r; };
const tips = async () => (await get('suggestions.json')).json();
const sample = async (file, name) => { try { open(readCSV(await (await get(file)).text()), name, await tips(), 'Harbor Street Cafe LLC'); } catch (error) { say(error.message, 'bad'); } };
$('edited').onclick = () => sample('cafe-tampered.csv', 'Sample: the same cafe, with one deposit raised by $2,000');
await sample('cafe.csv', 'Sample: a made-up cafe, September to November 2026');
