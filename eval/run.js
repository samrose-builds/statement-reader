// Scores the rules, and the rules plus Claude, on labeled deposits.
// Usage: node eval/run.js [set] [model]. deposits.json was used to improve the rules, so quote
// the score from holdout.json, which was written afterwards and run without further changes. Needs Claude Code installed and signed in.
import { readFileSync, writeFileSync } from 'node:fs';
import { classify } from '../src/classify.js';
import { suggest } from '../src/claude.js';
import { askWith } from '../tools/ask-claude.js';

const [set = 'holdout', model = 'sonnet'] = process.argv.slice(2);
const labeled = Object.entries(JSON.parse(readFileSync(new URL(`${set}.json`, import.meta.url))))
  .flatMap(([truth, list]) => list.map((desc, i) => ({ desc, truth, amount: 100000 + ((i * 7919) % 50) * 10000 })));
// Fixed shuffle, so Claude can't lean on the order of the answer key.
let seed = 7;
labeled.sort((a, b) => (a.desc < b.desc ? -1 : 1));
for (let i = labeled.length - 1; i > 0; i--) { seed = (seed * 48271) % 2147483647; const j = seed % (i + 1); [labeled[i], labeled[j]] = [labeled[j], labeled[i]]; }

const rules = labeled.map((d) => classify(d.desc, d.amount));
const open = labeled.map((d, i) => i).filter((i) => rules[i] === 'unsure');
const answers = await suggest(open.map((i) => labeled[i]), askWith(model));
const both = [...rules];
open.forEach((i, n) => { both[i] = answers[n].kind; });

const clear = labeled.filter((d) => d.truth !== 'unsure').length;
const score = (got) => ({
  sorted: got.filter((k, i) => labeled[i].truth !== 'unsure' && k === labeled[i].truth).length,
  wrong: got.filter((k, i) => k !== 'unsure' && k !== labeled[i].truth).length,
  falseSales: got.filter((k, i) => k === 'sale' && ['funding', 'notsale'].includes(labeled[i].truth)).length,
});
const result = { set, model, deposits: labeled.length, clear, sentToClaude: open.length, rules: score(rules), rulesAndClaude: score(both),
  mistakes: labeled.map((d, i) => ({ desc: d.desc, truth: d.truth, got: both[i], by: open.includes(i) ? 'claude' : 'rules', reason: answers[open.indexOf(i)]?.reason })).filter((m) => m.got !== m.truth) };
writeFileSync(new URL(`results-${set}-${model}.json`, import.meta.url), JSON.stringify(result, null, 1) + '\n');
console.log(JSON.stringify(result, null, 1));
