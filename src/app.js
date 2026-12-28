// The page: the sums on the left, and on the right the statement itself, marked with a highlighter color for each kind of money.
import { readCSV } from './csv.js';
import { checkDeal, dealRecord, draftReply, inWords } from './deal.js';
import { readEmail } from './eml.js';
import { readPDF } from './pdf.js';
import { analyze, groups, join, payer, prepare, total } from './statement.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (cents, digits = 0) => (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const date = (day, options) => new Date(`${day}T12:00`).toLocaleDateString('en-US', options);
const tidy = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bLlc\b/g, 'LLC');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const LABELS = { sale: 'Sale', funding: 'Funding', notsale: 'Not a sale', unsure: 'To decide', missed: 'Returned payment', advance: 'Advance payment', check: 'Advance?', debt: 'Loan payment', nsf: 'NSF / overdraft', cost: 'Expense' };
const PAID_CHOICES = ['advance', 'debt', 'cost'];
const CHOICES = ['sale', 'funding', 'notsale', 'unsure'];

let statement, result, views, owner, suggestions = {}, current = 'all', undo = null, find = '', place = null, ring = -1;
let deal = null, findings = [], reply = null;

function buildViews() {
  const { all, rows, positions, checks, months } = result;
  return {
    all: ['All transactions', rows],
    deposits: ['All deposits', all.deposits],
    sale: ['True revenue', all.sales],
    funding: ['Funding deposits', all.funding],
    notsale: ['Transfers, refunds and other money', rows.filter((r) => ['notsale', 'missed'].includes(r.kind))],
    check: ['Repeated payments that look like advances', all.check],
    missed: ['Advance payments that came back', all.missed],
    debt: ['Loan payments', all.debt],
    unsure: ['Deposits to decide', all.unsure],
    paid: ['Advance payments', all.paid],
    bounced: ['NSF and overdraft fees', all.bounced],
    below: ['Last line of each day that ended below zero', rows.filter((r, i) => r.balance < 0 && rows[i + 1]?.day !== r.day)],
    ...Object.fromEntries(checks.map((a, i) => [`check${i}`, [`${tidy(a.name)} payments`, a.payments]])),
    ...Object.fromEntries(positions.map((a, i) => [`advance${i}`, [`${tidy(a.name)} payments`, a.payments]])),
    ...Object.fromEntries(months.map((m) => [m.month, [`${date(`${m.month}-15`, { month: 'long', year: 'numeric' })} sales`, m.sales]])),
  };
}

// The pen color doubles as the key: the same mark is on the sum and on the lines it came from.
const PENS = { funding: 'funding', notsale: 'notsale', missed: 'advance', unsure: 'unsure', advance: 'advance', check: 'unsure' };
const pen = (kind, text) => (PENS[kind] ? `<mark class="${PENS[kind]}">${text}</mark>` : text);
const line = (view, label, value, style = '') =>
  `<button class="l ${style}" data-v="${view}" aria-pressed="${current === view}"><span>${label}</span><span>${value}</span></button>`;
const fact = (label, value, style = '') => `<div class="l ${style}"><span>${label}</span><span>${value}</span></div>`;

function drawSums() {
  const { all, months, positions, checks, missing, monthly, monthlyMost, taken, holdback, breaks, days, unread, hasBalance, worked, gap, opening, more, totalsOff } = result;
  const sales = total(all.sales), unclear = positions.filter((p) => p.often === 'Unclear');
  const lowest = Math.min(...days.map((d) => d.balance));
  $('sheet').innerHTML = [
    breaks.length ? `<p class="warn">${plural(breaks.length, 'balance')} ${breaks.length === 1 ? "doesn't" : "don't"} add up. The file may have been changed, or lines are missing. <button class="link" id="ring">${breaks.length > 1 ? 'Show next' : 'Show'}</button></p>` : '',
    gap && !breaks.length ? `<p class="warn">The lines come to ${usd(Math.abs(gap), 2)} ${gap > 0 ? 'less' : 'more'} than the ending balance printed on the statement. Something was changed, or lines are missing.</p>` : '',
    totalsOff ? `<p class="warn">${totalsOff === 1 ? 'A section\'s lines don\'t' : `${totalsOff} sections\' lines don\'t`} match the total printed under ${totalsOff === 1 ? 'it' : 'them'}. Something was changed, or lines are missing.</p>` : '',
    '<h2>Sales</h2>',
    line('deposits', 'All deposits', usd(total(all.deposits))),
    line('funding', pen('funding', 'Funding deposits'), usd(-total(all.funding))),
    line('notsale', pen('notsale', 'Transfers and refunds'), usd(-total(all.notsale) - total(all.missed))),
    all.unsure.length ? line('unsure', pen('unsure', `${plural(all.unsure.length, 'deposit')} to decide`), usd(-total(all.unsure))) : '',
    line('sale', 'True revenue', usd(sales), 'total'),
    fact('A month, on average', usd(monthly), 'soft'),
    all.unsure.length ? fact('If every yellow deposit is a sale', usd(monthlyMost), 'soft') : '',
    missing.length ? `<p class="warn">${missing.map((m) => date(`${m}-15`, { month: 'long', year: 'numeric' })).join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing.</p>` : '',
    total(all.unsure) > sales ? '<p class="note tight">Too low until you sort the yellow deposits. <button class="link" data-v="unsure">Sort them</button></p>' : '',
    `<h2>By month</h2><table><tr><th></th><th>Revenue</th><th>Deposits</th>${hasBalance ? '<th>Avg. balance</th>' : ''}</tr>`,
    ...months.map((m) => `<tr><td><button class="link" data-m="${m.month}">${date(`${m.month}-15`, { month: 'short', year: 'numeric' })}</button></td><td><button class="link" data-v="${m.month}" aria-pressed="${current === m.month}">${usd(total(m.sales))}</button></td><td>${m.deposits.length}</td>${hasBalance ? `<td>${usd(m.average)}</td>` : ''}</tr>`),
    '</table>',
    '<h2>Existing positions</h2>',
    ...(positions.length || checks.length ? [] : [fact('None found', '', 'soft')]),
    ...positions.map((a, i) => line(`advance${i}`, `${pen('advance', esc(tidy(a.name)))}<br><small>${inWords(a)}${a.active ? '' : ', stopped'}${a.funded.length ? `, funded ${date(a.funded.at(-1).day, { month: 'short', day: 'numeric' })}` : ''}</small>`, usd(a.paid))),
    ...checks.map((a, i) => line(`check${i}`, `${pen('check', `${esc(tidy(a.name))}?`)}<br><small>${inWords(a)}. Is this an advance?</small>`, usd(a.paid))),
    positions.length ? line('paid', `Holdback now<br><small>about ${usd(taken)} a month</small>`, `${holdback.toFixed(1)}%`) : '',
    unclear.length ? `<p class="note tight">${unclear.map((p) => esc(tidy(p.name))).join(' and ')} ${unclear.length > 1 ? 'have' : 'has'} too few payments to tell how often it's paid, so holdback leaves ${unclear.length > 1 ? 'them' : 'it'} out.</p>` : '',
    all.missed.length ? line('missed', pen('missed', 'Returned advance payments'), all.missed.length) : '',
    all.debt.length ? line('debt', 'Other loan payments', usd(-total(all.debt))) : '',
    '<h2>Balance</h2>',
    ...(hasBalance ? [fact('Average daily balance', usd(all.average)), fact('Lowest day', usd(lowest), lowest < 0 ? 'red' : ''), line('below', 'Days below zero', all.belowZero.length)] : []),
    line('bounced', 'NSF and overdraft fees', all.bounced.length),
    breaks.length || gap || totalsOff ? '' : `<p class="note">${checked({ hasBalance, worked, opening })}</p>`,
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
  if (!r.amount || r.kind === 'nsf') return r.amount ? LABELS[r.kind] : '';
  // 'check' and 'missed' are the reader's own marks, so they are offered only where it made them.
  const options = [...(r.amount < 0 ? PAID_CHOICES : CHOICES), ...(['check', 'missed'].includes(r.kind) ? [r.kind] : [])].map((k) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${LABELS[k]}</option>`).join('');
  const select = `<select id="kind${i}" data-row="${i}" aria-label="Count ${esc(r.desc)} as" class="${r.changed ? 'changed' : ['unsure', 'check'].includes(r.kind) ? 'todo' : r.kind === 'cost' ? 'quiet' : ''}">${options}</select>`;
  const tip = r.kind === 'unsure' && suggestions[r.desc];
  if (!tip) return select;
  return `${select}<div class="tip">Claude: ${esc(tip.reason)}${tip.kind === 'unsure' ? '' : `<button class="use" data-use="${i}">Count as ${LABELS[tip.kind].toLowerCase()}</button>`}</div>`;
}

// The application beside the statements. Each answer opens the lines that prove it.
function drawDeal() {
  const { application: app, email } = deal, open = findings.filter((f) => f.ok === false).length;
  const look = (f) => (f.view === 'ring' ? '<button class="link" data-ring>Show</button>' : f.view ? `<button class="link" data-v="${f.view}">Show</button>` : '');
  const text = reply?.text ?? draftReply(app, findings, email?.from);
  return `<article class="page deal"><header><h3>Deal check: ${esc(app.name)}</h3><span>${app.requested === null ? '' : `asking for ${usd(app.requested)}`}</span></header>
    ${email ? `<details><summary>Email from ${esc(email.from)}, ${plural(email.files.length, 'attachment')}</summary><p>${esc(email.text)}</p></details>` : ''}
    <table><thead><tr><th></th><th>Application says</th><th>Statements show</th><th></th></tr></thead><tbody>${findings.map((f) =>
      `<tr class="${f.ok === false ? 'off' : ''}"><td>${f.about}</td><td>${esc(f.says ?? 'Not found')}</td><td>${esc(f.shows)}</td><td>${look(f)}</td></tr>`).join('')}</tbody></table>
    <label for="reply"><b>${open ? `Draft reply, ${plural(open, 'thing')} to ask about` : 'Draft reply'}</b></label>
    <textarea id="reply" rows="${Math.min(18, text.split('\n').length + 3)}">${esc(text)}</textarea>
    <p class="act"><button class="use" id="approve">${reply?.at ? 'Approved' : 'Approve this reply'}</button> <button class="link" id="record">Copy deal record</button> <span id="done" role="status">${reply?.at ? `Approved by you at ${reply.at} and copied. Paste it into your email.` : 'Nothing is sent from this page.'}</span></p></article>`;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

async function approve() {
  const text = $('reply').value, copied = await copy(text);
  reply = { text, edited: reply?.edited, at: new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) };
  $('approve').textContent = 'Approved';
  $('done').textContent = `Approved by you at ${reply.at}${copied ? ' and copied. Paste it into your email.' : '. Select the text to copy it into your email.'}`;
}

async function record() {
  const text = JSON.stringify(dealRecord(deal.application, findings, result, reply?.at ? reply : null), null, 2);
  $('done').textContent = (await copy(text)) ? 'Deal record copied, ready to paste into a CRM import.' : 'Copying is blocked here. The record is below.';
  if ($('done').textContent.startsWith('Copying')) $('done').insertAdjacentHTML('afterend', `<textarea readonly rows="12">${esc(text)}</textarea>`);
}

// One choice for every deposit that came in the same way. Each line can still be changed on its own.
const drawGroups = (list) => `<article class="page"><header><h3>Sort these together</h3></header><table class="groups"><tbody>${list.map((g) =>
  `<tr><td>${esc(g.name === g.name.toUpperCase() ? tidy(g.name) + (g.name.includes(' ') ? '' : ' deposits') : tidy(g.name.split(' payments')[0]) + ' payments')}</td><td>${plural(g.list.length, g.paid ? 'payment' : 'deposit')}</td><td>${usd(Math.abs(total(g.list)))}</td><td><select data-group="${esc(g.name)}" class="todo" aria-label="Count all ${esc(g.name)} as"><option value="">Count all as...</option>${(g.paid ? PAID_CHOICES : CHOICES.slice(0, 3)).map((k) => `<option value="${k}">${LABELS[k]}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></article>`;

function drawPages() {
  const [title, every] = views[current];
  const rows = find ? every.filter((r) => `${r.desc} ${usd(Math.abs(r.amount), 2)} ${(Math.abs(r.amount) / 100).toFixed(2)}`.toLowerCase().includes(find)) : every;
  const wrong = new Set(result.breaks), index = new Map(result.rows.map((r, i) => [r, i]));
  $('rt').textContent = title;
  $('rs').textContent = plural(rows.length, 'line') + (current === 'all' ? '' : `, ${usd(total(rows), 2)}`);
  $('all').hidden = current === 'all' && !find;
  $('bar').hidden = current === 'all' && !find;
  $('undo').hidden = !undo;
  if (undo) $('undo').firstElementChild.textContent = undo.text;
  const months = Object.entries(Object.groupBy(rows, (r) => r.day.slice(0, 7)));
  const together = current === 'unsure' && !find ? groups(rows) : /^check/.test(current) && !find ? groups(rows).map((g) => ({ ...g, paid: true })) : [];
  $('pages').innerHTML = (deal && current === 'all' && !find ? drawDeal() : '') + (together.length ? drawGroups(together) : '') + (months.map(([month, list], n) => `<article class="page" id="m-${month}">
    <header><h3>${esc(owner)}</h3><span>${date(`${month}-15`, { month: 'long', year: 'numeric' })}</span></header>
    <table><thead><tr><th>Date</th><th>Description</th><th>Withdrawals</th><th>Deposits</th><th>Balance</th><th>Counted as</th></tr></thead><tbody>${list.map((r) => {
      const i = index.get(r), amount = pen(r.kind, usd(Math.abs(r.amount), 2).slice(1));
      const balance = r.balance === null ? '' : usd(r.balance, 2).replace('$', '');
      const note = wrong.has(r) ? `<div class="tip red">Should be ${usd((i ? result.rows[i - 1].balance : result.opening) + r.amount, 2)}</div>` : '';
      return `<tr data-i="${i}"><td>${date(r.day, { month: '2-digit', day: '2-digit' })}</td><td>${pen(r.kind, esc(r.desc))}</td><td>${r.amount < 0 ? amount : ''}</td><td>${r.amount < 0 ? '' : amount}</td><td class="${r.balance !== null && r.balance < 0 ? 'red' : ''}">${wrong.has(r) ? `<span class="ring">${balance}</span>` : balance}</td><td>${margin(r, i)}${note}</td></tr>`;
    }).join('')}</tbody></table><footer>Page ${n + 1} of ${months.length}</footer></article>`).join('') || `<article class="page">${find ? 'No lines match.' : current === 'unsure' ? 'Every deposit has been sorted.' : 'No lines here.'}</article>`);
}

function draw() {
  result = analyze(statement);
  if (deal) findings = checkDeal(deal.application, result, deal.statements);
  views = buildViews();
  if (!views[current]) current = 'all';
  drawSums(); drawPages();
  document.documentElement.style.setProperty('--top', `${$('top').offsetHeight}px`);
}

function say(text, style = '') { $('who').textContent = text; $('who').className = style; }

function open(raw, name, tips = {}, title = name, found = null) {
  statement = prepare(raw);
  owner = title;
  deal = found;
  reply = null;
  suggestions = tips;
  current = 'all';
  undo = null; place = null; ring = -1; find = $('find').value = '';
  say(name);
  draw();
  scrollTo(0, 0);
  document.querySelector('aside').scrollTop = 0;
}

// Returns one part for each document: a statement's transactions, or an application.
async function read(name, data) {
  const isPDF = String.fromCharCode(...data.subarray(0, 5)) === '%PDF-';
  if (!isPDF && !/\.pdf$/i.test(name)) return { name, ...readCSV(new TextDecoder().decode(data)) };
  // Loading the worker as a normal module keeps PDFs working where a page isn't allowed to start workers.
  const [pdfjs, worker] = await Promise.all([import('../vendor/pdf.min.mjs'), import('../vendor/pdf.worker.min.mjs')]);
  globalThis.pdfjsWorker = worker;
  return { name, ...(await readPDF(pdfjs, data)) };
}

async function openFiles(files, name = files.length === 1 ? files[0].name : `${files.length} files`, tips = {}) {
  say(`Reading ${name}`, 'busy');
  try {
    let email = null, papers = [];
    for (const file of files) {
      const data = new Uint8Array(await file.arrayBuffer());
      if (/\.eml$/i.test(file.name)) { email = readEmail(data); papers.push(...email.files); } else papers.push({ name: file.name, data });
    }
    const parts = [], skipped = [];
    for (const paper of papers) {
      try {
        const part = await read(paper.name, paper.data);
        if (!part.application && !part.rows.length) prepare(part);
        parts.push(part);
      } catch (error) {
        // Emails carry logos and checks too, so one odd attachment shouldn't stop the rest.
        if (!email) throw new Error(papers.length > 1 ? `${paper.name}: ${error.message}` : error.message);
        skipped.push(paper.name);
      }
    }
    const { application } = parts.find((p) => p.application) ?? {}, statements = parts.filter((p) => p.rows);
    if (!statements.length) throw new Error(application ? 'That is an application. Open it together with the bank statements.' : 'No bank statements found in this email.');
    open(join(statements), skipped.length ? `${name}. Could not read ${skipped.join(', ')}` : name, tips, application?.name ?? name, application ? { application, email, statements } : null);
  } catch (error) { say(`${error.message} Still showing the last file.`, 'bad'); $('who').scrollIntoView({ block: 'nearest' }); }
}

// New facts need a new look: an approval never outlives the numbers it was given for.
const staleReply = () => { reply = reply?.edited ? { ...reply, at: null } : null; };

// Every choice can be undone, whether it was for one line or a whole group.
function decide(rows, kind, what) {
  undo = { before: rows.map((r) => [r, r.kind, r.changed]), text: `${what} counted as ${LABELS[kind].toLowerCase()}.` };
  rows.forEach((r) => Object.assign(r, { kind, changed: true }));
  staleReply();
  draw();
}

function count(i, kind) {
  decide([statement.rows[i]], kind, tidy(statement.rows[i].desc));
  // Its menu is gone if the line left this list, so move on to the next one.
  const next = $(`kind${i}`) ?? [...document.querySelectorAll('select[data-row]')].find((el) => Number(el.dataset.row) > i) ?? $('back');
  next.focus({ preventScroll: true });
}

function countGroup(name, kind) {
  const paid = PAID_CHOICES.includes(kind);
  const list = statement.rows.filter((r) => r.kind === (paid ? 'check' : 'unsure') && payer(r.desc) === name);
  decide(list, kind, plural(list.length, paid ? 'payment' : 'deposit'));
  toTop();
  $('back').focus({ preventScroll: true });
}

const barHeight = () => $('top').offsetHeight;
const toTop = () => { const y = document.querySelector('main').getBoundingClientRect().top; if (y < 0 || stacked()) scrollBy(0, y); };
const stacked = () => matchMedia('(max-width:1180px)').matches;

// Remembers the line at the top of the screen, so leaving a filter puts you back where you were.
function keepPlace() {
  const row = [...document.querySelectorAll('tr[data-i]')].find((tr) => tr.getBoundingClientRect().bottom > barHeight());
  place = row ? { i: row.dataset.i, y: row.getBoundingClientRect().top } : null;
}

function show(view) {
  if (current === 'all' && !find) keepPlace();
  const from = current;
  current = view;
  find = $('find').value = '';
  draw();
  if (view !== 'all') { toTop(); $('rt').focus({ preventScroll: true }); return; }
  const row = place && document.querySelector(`tr[data-i="${place.i}"]`);
  if (row) scrollBy(0, row.getBoundingClientRect().top - place.y);
  document.querySelector(`[data-v="${from}"]`)?.focus({ preventScroll: true });
}

function whole() { if (current !== 'all' || find) { current = 'all'; find = $('find').value = ''; draw(); } }

document.addEventListener('click', (e) => {
  const use = e.target.closest('[data-use]');
  if (use) return count(Number(use.dataset.use), suggestions[statement.rows[use.dataset.use].desc].kind);
  const month = e.target.closest('[data-m]')?.dataset.m;
  if (month) { whole(); return $(`m-${month}`)?.scrollIntoView(); }
  if (e.target.id === 'approve') return approve();
  if (e.target.id === 'record') return record();
  if (e.target.closest('#ring, [data-ring]')) {
    whole();
    const rings = document.querySelectorAll('.ring');
    ring = (ring + 1) % rings.length;
    return rings[ring].scrollIntoView({ block: 'center' });
  }
  const view = e.target.closest('[data-v]')?.dataset.v;
  if (view) show(current === view ? 'all' : view);
});
// Arrow keys on a closed menu would pick a value straight away. Open the menu instead.
$('pages').addEventListener('keydown', (e) => {
  if (e.target.matches('select') && /^Arrow(Up|Down)$/.test(e.key) && e.target.showPicker) { e.preventDefault(); e.target.showPicker(); }
});
$('all').onclick = () => show('all');
$('sums').onclick = () => { scrollTo(0, 0); };
// Changing the words after approving means approving again.
$('pages').addEventListener('input', (e) => {
  if (e.target.id !== 'reply') return;
  reply = { text: e.target.value, edited: true, at: null };
  $('approve').textContent = 'Approve this reply';
  $('done').textContent = 'Nothing is sent from this page.';
});
$('find').oninput = (e) => { if (!find && current === 'all') keepPlace(); find = e.target.value.trim().toLowerCase(); drawPages(); toTop(); };
$('back').onclick = () => { undo.before.forEach(([r, kind, changed]) => Object.assign(r, { kind, changed })); undo = null; staleReply(); draw(); $('rt').focus({ preventScroll: true }); };
$('pages').onchange = (e) => {
  if (e.target.dataset.group && e.target.value) return countGroup(e.target.dataset.group, e.target.value);
  if (e.target.dataset.row) count(Number(e.target.dataset.row), e.target.value);
};
$('file').onchange = (e) => { const files = [...e.target.files]; if (files.length) openFiles(files); e.target.value = ''; };

const get = async (path) => { const r = await fetch(new URL(`../samples/${path}`, import.meta.url)); if (!r.ok) throw new Error('The sample file did not load.'); return r; };
const tips = async () => (await get('suggestions.json')).json();
const sample = async (file, name) => { try { open(readCSV(await (await get(file)).text()), name, await tips(), 'Harbor Street Cafe LLC'); } catch (error) { say(error.message, 'bad'); } };
const DEAL = 'Sample: a broker\'s email for a made-up cafe';
const openDeal = async () => { try { await openFiles([new File([await (await get('deals/harbor-street-cafe.eml')).blob()], 'deal.eml')], DEAL, await tips()); } catch (error) { say(error.message, 'bad'); } };
$('deal').onclick = openDeal;
$('edited').onclick = () => sample('cafe-tampered.csv', 'Sample: the same cafe, with one deposit raised by $2,000');
$('plain').onclick = () => sample('cafe.csv', 'Sample: a made-up cafe, September to November 2026');
await openDeal();
