// The page: a worksheet on the left, the statement it came from on the right.
import { readCSV } from './csv.js';
import { readPDF } from './pdf.js';
import { analyze, prepare, total } from './statement.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (cents, digits = 0) => (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const date = (day, options) => new Date(`${day}T12:00`).toLocaleDateString('en-US', options);
const tidy = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const LABELS = { sale: 'Sale', funding: 'Lender money', notsale: 'Not a sale', unsure: 'Not sorted yet', advance: 'Advance payment', nsf: 'Bounced fee', cost: 'Expense' };
const CHOICES = ['sale', 'funding', 'notsale', 'unsure'];

let statement, result, views, suggestions = {}, current = 'all';

function buildViews() {
  const { all, rows, breaks, advances, months } = result;
  return {
    all: ['All transactions', rows],
    deposits: ['All deposits', all.deposits],
    sale: ['Real sales', all.sales],
    funding: ['Money from lenders', all.funding],
    notsale: ['Transfers, refunds and other money', all.notsale],
    unsure: ['Deposits not sorted yet', all.unsure],
    paid: ['Advance payments', all.paid],
    bounced: ['Bounced payment fees', all.bounced],
    below: ['Transactions that left the balance below zero', rows.filter((r) => r.balance < 0)],
    breaks: ["Lines where the balance doesn't add up", breaks],
    ...Object.fromEntries(advances.map((a, i) => [`advance${i}`, [`${tidy(a.name)} payments`, a.payments]])),
    ...Object.fromEntries(months.map((m) => [m.month, [`${date(`${m.month}-15`, { month: 'long', year: 'numeric' })} sales`, m.sales]])),
  };
}

const line = (view, label, value, style = '') =>
  `<button class="l ${style}" data-v="${view}" aria-pressed="${current === view}"><span>${label}</span><span>${value}</span></button>`;
const fact = (label, value, style = '') => `<div class="l"><span>${label}</span><span class="${style}">${value}</span></div>`;

function drawWorksheet() {
  const { all, months, advances, breaks, days, unread } = result;
  const sales = total(all.sales);
  const share = sales > 0 ? (-total(all.paid) / sales) * 100 : 0;
  const lowest = Math.min(...days.map((d) => d.balance));
  $('sheet').innerHTML = [
    breaks.length ? `<div class="warn"><span>The balance is wrong on ${plural(breaks.length, 'line')}. The file may have been changed, or lines are missing.</span><button data-v="breaks">Show</button></div>` : '',
    '<h2>Sales</h2>',
    line('deposits', 'All deposits', usd(total(all.deposits))),
    line('funding', 'Less money from lenders', usd(-total(all.funding))),
    line('notsale', 'Less transfers and refunds', usd(-total(all.notsale))),
    all.unsure.length ? line('unsure', `Less ${plural(all.unsure.length, 'deposit')} not sorted yet`, usd(-total(all.unsure))) : '',
    line('sale', 'Real sales', usd(sales), 'total'),
    `<div class="l soft"><span>Average a month</span><span>${usd(sales / months.length)}</span></div>`,
    '<h2>Advances already being paid</h2>',
    ...(advances.length
      ? [...advances.map((a, i) => line(`advance${i}`, `${esc(tidy(a.name))}<br><small>${a.often}, about ${usd(a.each)}</small>`, usd(a.paid))),
        line('paid', 'Share of real sales', `${share.toFixed(1)}%`, share > 10 ? 'red' : '')]
      : ['<div class="l soft">None found</div>']),
    '<h2>Cash in the bank</h2>',
    fact('Average daily balance', usd(all.average)),
    fact('Lowest day', usd(lowest), lowest < 0 ? 'red' : ''),
    line('below', 'Days that ended below zero', all.belowZero.length),
    line('bounced', 'Bounced payment fees', all.bounced.length),
    '<h2>By month</h2><table><tr><th>Month</th><th>Sales</th><th>Avg. balance</th></tr>',
    ...months.map((m) => `<tr><td>${date(`${m.month}-15`, { month: 'long' })}</td><td><button data-v="${m.month}">${usd(total(m.sales))}</button></td><td>${usd(m.average)}</td></tr>`),
    '</table>',
    breaks.length ? '' : '<div class="check"><span>Balances add up from the first line to the last. The first line has nothing before it to check against.</span></div>',
    unread ? `<div class="check red">${plural(unread, 'line')} could not be read and ${unread === 1 ? 'was' : 'were'} left out.</div>` : '',
  ].join('');
}

function drawRows() {
  const [title, rows] = views[current];
  const wrong = new Set(result.breaks);
  $('rt').textContent = title;
  $('rs').textContent = plural(rows.length, 'line') + (current === 'all' ? '' : `, total ${usd(total(rows), 2)}`);
  $('all').hidden = current === 'all';
  $('rows').tBodies[0].innerHTML = rows.map((r) => {
    const i = result.rows.indexOf(r);
    const tip = r.kind === 'unsure' && suggestions[r.desc];
    const notes = [
      wrong.has(r) ? `<br><span class="red">The balance should be ${usd(result.rows[i - 1].balance + r.amount, 2)}. The file says ${usd(r.balance, 2)}.</span>` : '',
      tip ? `<div class="tip"><span>${tip.kind === 'unsure' ? "Claude isn't sure either." : `Claude suggests: ${LABELS[tip.kind].toLowerCase()}.`} ${esc(tip.reason)}</span>${tip.kind === 'unsure' ? '' : `<button data-use="${i}">Use this</button>`}</div>` : '',
    ].join('');
    const kind = r.amount > 0
      ? `<select id="kind${i}" data-row="${i}" aria-label="Count ${esc(r.desc)} as" class="${r.changed ? 'changed' : r.kind === 'unsure' ? 'open' : ''}">${CHOICES.map((k) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${LABELS[k]}</option>`).join('')}</select>`
      : LABELS[r.kind];
    return `<tr data-day="${r.day}"><td>${date(r.day, { month: 'short', day: 'numeric' })}</td><td>${esc(r.desc)}${notes}</td><td>${kind}</td><td>${usd(r.amount, 2)}</td><td class="${r.balance < 0 ? 'red' : ''}">${usd(r.balance, 2)}</td></tr>`;
  }).join('') || '<tr><td></td><td>No lines here.</td></tr>';
}

const EDGE = { left: 2, right: 28, top: 26, bottom: 26 };

function drawChart() {
  const svg = $('chart'), width = svg.clientWidth, height = 150, { days, rows } = result;
  if (!width) return;
  const balances = days.map((d) => d.balance), high = Math.max(...balances, 0), low = Math.min(...balances, 0);
  const x = (i) => EDGE.left + (i * (width - EDGE.left - EDGE.right)) / Math.max(days.length - 1, 1);
  const y = (v) => EDGE.top + ((high - v) / (high - low || 1)) * (height - EDGE.top - EDGE.bottom);
  const zero = y(0), end = width - EDGE.right + 2;
  const path = balances.map((b, i) => (i ? `H${x(i).toFixed(1)}V` : `M${x(0)} `) + y(b).toFixed(1)).join('');
  const months = days.map((d, i) => (!i || d.day.endsWith('-01') ? `<text x="${x(i)}" y="${height - 5}">${date(d.day, { month: 'short' })}</text>` : ''));
  const loans = rows.filter((r) => r.kind === 'funding').map((r) => {
    const i = days.findIndex((d) => d.day === r.day), flip = x(i) > width * 0.7;
    return `<line x1="${x(i)}" x2="${x(i)}" y1="16" y2="${y(days[i].balance)}" stroke="var(--ink)" stroke-dasharray="2 3"/><text x="${x(i) + (flip ? -4 : 4)}" y="12" text-anchor="${flip ? 'end' : 'start'}" style="fill:var(--ink)">${esc(tidy(r.desc.split(/\s+/)[0]))} lends ${usd(r.amount)}</text>`;
  });
  svg.innerHTML = `<rect x="0" y="${zero}" width="${end}" height="${y(low) - zero}" fill="var(--red)" opacity=".13"/><line x1="0" x2="${end}" y1="${zero}" y2="${zero}" stroke="var(--rule)"/><text x="${width}" y="${zero + 4}" text-anchor="end">$0</text><path d="${path}" fill="none" stroke="var(--green)" stroke-width="1.8"/>${months.join('')}${loans.join('')}`;
}

function draw() {
  result = analyze(statement);
  views = buildViews();
  if (!views[current]) current = 'all';
  drawWorksheet(); drawRows(); drawChart();
}

function say(text, style = '') { $('who').textContent = text; $('who').className = style; }

function open(raw, name, tips = {}) {
  statement = prepare(raw);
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
  const bar = document.querySelector('.bar');
  if (matchMedia('(max-width:980px)').matches) bar.scrollIntoView();
  else if (bar.getBoundingClientRect().top < 0) scrollTo(0, 0);
});
$('all').onclick = () => { current = 'all'; draw(); };
$('rows').onchange = (e) => { if (e.target.dataset.row) count(Number(e.target.dataset.row), e.target.value); };
$('file').onchange = (e) => { const [file] = e.target.files; if (file) openFile(file); e.target.value = ''; };
$('chart').onclick = (e) => {
  const box = $('chart').getBoundingClientRect(), last = result.days.length - 1;
  const i = Math.round(((e.clientX - box.left - EDGE.left) / (box.width - EDGE.left - EDGE.right)) * last);
  const { day } = result.days[Math.max(0, Math.min(last, i))];
  current = 'all';
  draw();
  const rows = [...document.querySelectorAll('#rows tbody tr')], first = rows.find((r) => r.dataset.day >= day);
  first?.scrollIntoView({ block: 'center' });
  rows.filter((r) => r.dataset.day === first?.dataset.day).forEach((r) => r.classList.add('hit'));
};

const get = async (path) => { const r = await fetch(new URL(`../samples/${path}`, import.meta.url)); if (!r.ok) throw new Error('The sample file did not load.'); return r; };
const tips = async () => (await get('suggestions.json')).json();
const sample = async (file, name) => { try { open(readCSV(await (await get(file)).text()), name, await tips()); } catch (error) { say(error.message, 'bad'); } };
$('edited').onclick = () => sample('cafe-tampered.csv', 'Harbor Street Cafe again, with one deposit raised by $2,000');
await sample('cafe.csv', 'Harbor Street Cafe, a made-up business, September to November 2026');
if (result) new ResizeObserver(drawChart).observe($('chart'));
