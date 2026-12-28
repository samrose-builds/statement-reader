// Asks Claude about a statement's unclear deposits and saves the answers.
// Usage: node tools/suggest.js samples/cafe.csv samples/suggestions.json
import { readFileSync, writeFileSync } from 'node:fs';
import { readCSV } from '../src/csv.js';
import { prepare } from '../src/statement.js';
import { suggest } from '../src/claude.js';
import { askWith } from './ask-claude.js';

const [file, out] = process.argv.slice(2);
const unsure = prepare(readCSV(readFileSync(file, 'utf8'))).rows.filter((r) => r.kind === 'unsure');
const answers = await suggest(unsure, askWith('sonnet'));
writeFileSync(out, JSON.stringify(Object.fromEntries(unsure.map((r, i) => [r.desc, answers[i]])), null, 1) + '\n');
console.log(readFileSync(out, 'utf8'));
