// Reads the typed fields of a funding application. A field it can't find stays null and is shown as not found.
// Social security numbers, birth dates and tax IDs are recognised only so they can be thrown away.
import { toCents } from './csv.js';

const FIELDS = {
  name: /legal (?:business )?name|business (?:legal )?name|company name/,
  dba: /d\/?b\/?a|doing business as/,
  state: /state/,
  monthly: /(?:average |avg\.? )?(?:gross )?monthly (?:sales|volume|revenue|deposits)/,
  annual: /(?:gross )?annual (?:gross )?(?:sales|revenue)/,
  requested: /(?:amount|funding|capital) requested|requested amount/,
  advances: /(?:any )?(?:current|existing|open|outstanding) (?:cash )?(?:advances?|positions?)(?: or loans)?/,
  funders: /with whom|(?:current )?funders?(?: names?)?/,
  owner: /owner(?:'s)? name|principal(?: name)?/,
  signature: /(?:owner )?signature|signed by/,
};
const PRIVATE = /ssn|social security(?: number)?|date of birth|dob|ein|tax id|federal tax id/;
const LABEL = new RegExp(`(?:^|\\s)(?:${[...Object.entries(FIELDS).map(([key, re]) => `(?<${key}>${re.source})`), `(?<private>${PRIVATE.source})`].join('|')})\\s*[:?]\\s*`, 'gi');

// Lines come with a tab wherever the page leaves a wide gap, so a value stops at the next column.
export function readApplication(lines) {
  const got = Object.fromEntries(Object.keys(FIELDS).map((key) => [key, null]));
  for (const line of lines) {
    const labels = [...line.matchAll(LABEL)];
    labels.forEach((m, i) => {
      const key = Object.keys(m.groups).find((k) => m.groups[k]);
      const value = line.slice(m.index + m[0].length, labels[i + 1]?.index).trim().split('\t')[0].trim();
      // A blank answer runs on to the next label on the line, such as "Signature:   Date: 12/01/2026".
      if (key !== 'private' && value && !/^[_$\s]+$|:$|^[A-Z][\w' /]{0,30}:/i.test(value)) got[key] ??= value;
    });
  }
  if (Object.values(got).filter(Boolean).length < 3 || !got.name) return null;
  const monthly = toCents(got.monthly), annual = toCents(got.annual);
  const none = /^(no|none|n\/a|0)\b/i, yes = /^yes\b[\s,:;-]*/i;
  const funders = got.advances === null && got.funders === null ? null
    : none.test(got.advances ?? '') || none.test(got.funders ?? '') ? [] : (got.funders ?? got.advances).replace(yes, '').split(/,|;|\band\b|&/).map((s) => s.trim()).filter(Boolean);
  return {
    name: got.name, dba: got.dba, state: got.state ? got.state.toUpperCase().replace(/^(CALIFORNIA|CA)\b.*$/, 'CA') : null, owner: got.owner,
    monthly: monthly ?? (annual === null ? null : Math.round(annual / 12)),
    requested: toCents(got.requested),
    // null means the question was left blank.
    funders,
    unnamed: /^y(es)?\b/i.test(got.advances ?? '') && !funders.length,
    signed: Boolean(got.signature),
  };
}
