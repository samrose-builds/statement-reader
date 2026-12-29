// Compares what a funding application says with what the bank statements show, and drafts questions for the broker.
// It only asks questions. There is no approve or decline here, and nothing is ever sent.

// Example limits. A real funder would set its own.
export const LIMITS = { months: 3, monthsInCalifornia: 4, salesGap: 0.15 };

const usd = (cents) => '$' + Math.round(cents / 100).toLocaleString('en-US');
const monthName = (month) => new Date(`${month}-15T12:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const dayName = (day) => new Date(`${day}T12:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const tidy = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bLlc\b/g, 'LLC');
const list = (items) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const plain = (s = '') => (s ?? '').toUpperCase().replace(/\b(LLC|INC|CORP|CO|LTD|THE)\b|[^A-Z0-9]/g, '');
export const inWords = (p) => (p.often === 'Unclear' ? usd(p.each) : `${usd(p.each)} ${p.often.toLowerCase()}`);

// Each finding: what the application says, what the statements show, whether they agree, and what to ask.
// ok is true, false, or null when there is nothing to compare. view names the lines that prove it.
export function checkDeal(app, result, statements) {
  const findings = [], add = (f) => findings.push({ ask: null, view: null, ...f });
  const { positions, checks, monthly, monthlyMost, breaks, gap, missing, gaps = [], unread, hasBalance, totalsOff } = result;

  const live = positions.filter((p) => p.active), names = live.map((p) => `${tidy(p.name)} (${inWords(p)})`);
  const told = app.funders?.map(plain) ?? [];
  const same = (p, t) => t && (plain(p.name).includes(t) || t.includes(plain(p.name))), first = (name) => plain(name.split(' ')[0]);
  // A name that only shares its first word, such as "Kapitus LLC" and "Kapitus Servicing", can answer for one funder, not several.
  const spare = (app.funders ?? []).filter((_, i) => !live.some((p) => same(p, told[i])));
  const hidden = live.filter((p) => {
    if (told.some((t) => same(p, t))) return false;
    const at = spare.findIndex((name) => first(name) && first(name) === first(p.name));
    if (at >= 0) spare.splice(at, 1);
    return at < 0;
  });
  add({
    id: 'advances', about: 'Current advances', says: app.unnamed ? 'Yes, but not who' : app.funders === null ? 'Left blank' : app.funders.length ? app.funders.join(', ') : 'None',
    shows: live.length ? `${live.length} being paid: ${list(names)}${checks.length ? `. ${checks.length} more to check: ${list(checks.map((p) => `${tidy(p.name)} (${inWords(p)})`))}` : ''}` : checks.length ? 'None known, but some payments need checking' : 'None found',
    ok: !hidden.length && !checks.length && !(app.unnamed && live.length), view: checks.length && !hidden.length ? 'check' : live.length ? 'paid' : null,
    ask: hidden.length ? `The application ${app.unnamed ? 'says there are current advances but not who they are with' : app.funders?.length ? `doesn't mention ${list(hidden.map((p) => tidy(p.name)))}` : app.funders ? 'says there are no current advances' : 'leaves current advances blank'}${app.unnamed ? '. The' : ', but the'} statements show payments of ${list(hidden.map((p) => `${inWords(p)} to ${tidy(p.name)}`))}. Can you confirm ${hidden.length > 1 ? 'these' : 'this'} and send the payoff ${hidden.length > 1 ? 'letters' : 'letter'}?`
      : checks.length ? `What are the repeated payments of ${list(checks.map((p) => `${inWords(p)} to ${tidy(p.name)}`))} for?` : null,
  });

  // The benefit of the doubt: every undecided deposit counts as a sale before this is called a gap.
  const short = app.monthly !== null && app.monthly > monthlyMost * (1 + LIMITS.salesGap);
  add({
    id: 'sales', about: 'Sales a month', says: app.monthly === null ? 'Not found' : usd(app.monthly),
    shows: monthlyMost > monthly ? `${usd(monthly)}, or ${usd(monthlyMost)} if every undecided deposit counts` : usd(monthly),
    ok: app.monthly === null ? null : !short, view: 'sale',
    ask: short ? `The application lists ${usd(app.monthly)} a month in sales. We count about ${usd(monthly)} from these statements. Is there another account, or sales that don't show up here?` : null,
  });

  const need = app.state === 'CA' ? LIMITS.monthsInCalifornia : LIMITS.months, have = result.covered;
  const lost = [...missing.map(monthName), ...gaps.map((g) => `${dayName(g.from)} to ${dayName(g.to)}`)];
  add({
    id: 'months', about: 'Months of statements', says: `${need} needed${app.state === 'CA' ? ' (California)' : ''}`,
    shows: lost.length ? `${have} covered, ${list(lost)} missing` : `${have} covered`, ok: !lost.length && have >= need,
    ask: missing.length && !gaps.length ? `The ${list(missing.map(monthName))} statement${missing.length > 1 ? 's are' : ' is'} missing. Can you send ${missing.length > 1 ? 'them' : 'it'}?` : lost.length ? `The statements for ${list(lost)} are missing. Can you send them?` : have < need ? `We need ${need} months of statements and have ${have}. Can you send the rest?` : null,
  });

  const printed = statements.every((s) => s.top);
  const others = statements.filter((s) => s.top && app.name && ![app.name, app.dba].filter(Boolean).some((n) => plain(s.top).includes(plain(n))));
  add({
    id: 'name', about: 'Business name', says: app.name, shows: others.length ? `Not on ${list(others.map((s) => s.name))}` : printed ? 'On every statement' : "Can't be checked on a CSV", ok: others.length ? false : printed ? true : null,
    ask: others.length ? `We couldn't find ${app.name} on ${list(others.map((s) => s.name))}. Whose account is that?` : null,
  });

  // A missing statement breaks the chain of balances by itself, so it isn't reported twice.
  const altered = breaks.filter((r) => !gaps.some((g) => g.row === r) && !missing.some((m) => r.day.slice(0, 7) > m && r === breaks.find((b) => b.day.slice(0, 7) > m)));
  const wrong = altered.length || (gap && !breaks.length) || totalsOff;
  add({
    id: 'balances', about: 'Statement balances', says: '', ok: wrong || unread ? false : hasBalance ? true : null,
    shows: altered.length ? `${altered.length} ${altered.length > 1 ? "don't" : "doesn't"} add up` : wrong ? "The lines don't match the printed totals" : unread ? `${unread} lines could not be read` : hasBalance ? 'Add up' : "Can't be checked, none are printed", view: altered.length ? 'ring' : null,
    ask: wrong ? 'Some balances on the statements don\'t add up. Can the merchant download fresh copies from the bank, or connect the account?' : unread ? 'Some lines on the statements could not be read. Can you send the original PDFs from the bank?' : null,
  });

  add({ id: 'signature', about: 'Signature', says: app.signed ? 'Signed' : 'Not found', shows: '', ok: app.signed, ask: app.signed ? null : 'The application isn\'t signed. Can you send a signed copy?' });
  return findings;
}

export function draftReply(app, findings, to) {
  const asks = findings.map((f) => f.ask).filter(Boolean), first = (to ?? '').split(/\s+/)[0];
  const open = `Hi${first ? ` ${first}` : ''},\n\nThanks for sending ${app.name} over. `;
  if (!asks.length) return `${open}We have what we need for now and will get back to you.\n\nThanks`;
  return `${open}Before we can go further, can you help with ${asks.length > 1 ? 'these' : 'this'}?\n\n${asks.map((a, i) => (asks.length > 1 ? `${i + 1}. ${a}` : a)).join('\n')}\n\nThanks`;
}

// What a CRM would need, with who made each decision. It holds no private identity fields, because none are read.
export function dealRecord(app, findings, result, approval) {
  return {
    business: app.name, dba: app.dba, state: app.state, requested: app.requested === null ? null : app.requested / 100,
    salesPerMonth: { stated: app.monthly === null ? null : app.monthly / 100, confirmed: result.monthly / 100, ifAllUndecidedCount: result.monthlyMost / 100 },
    positions: result.positions.map((p) => ({ funder: tidy(p.name), payment: p.each / 100, often: p.often, active: p.active, paidOnStatements: p.paid / 100 })),
    holdbackPercent: Number(result.holdback.toFixed(1)),
    openQuestions: findings.filter((f) => f.ask).map((f) => f.id),
    decidedByAPerson: result.rows.filter((r) => r.changed).map((r) => ({ day: r.day, description: r.desc, amount: r.amount / 100, countedAs: r.kind })),
    reply: approval ? { approvedAt: approval.at, text: approval.text, sent: false } : null,
  };
}
