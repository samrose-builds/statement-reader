// Decides what each transaction is, from its description alone.
// The rules only answer when the wording is clear. Everything else is 'unsure',
// which never counts as sales until Claude suggests a label and a person accepts it.

export const DEPOSIT_KINDS = ['sale', 'funding', 'notsale', 'unsure'];

const NOT_A_LENDER = /\b(capital one|advance auto)\b/i;
const LENDER = /\b(capital|funding|advance|lending|loans?|merchant cash|sba|eidl)\b/i;
const OWNER_MONEY = /\b(owner|shareholder|member)\b.*\b(contribution|draw)\b|\bowner\b.*\bdeposit\b/i;
// "Transfer" alone is not enough: Stripe, PayPal and overdraft lines all use the word.
const NOT_A_SALE = /\b(transfer|xfer) from (sav|chk|check|payroll|personal)|\b(refund|reversal|returned|tax ref|interest|cash ?back|insurance claim|deposit correction|cash reward|purchase return|acct ?verify|payroll)\b/i;
const CARD_SALES = /\b(square|stripe|shopify|toast|clover|doordash|grubhub|uber ?eats|bankcard|merch(ant)? (dep|settlement)|pos deposit|american express settlement)\b/i;
const BOUNCED = /\b(nsf|insufficient|overdraft|returned item)\b/i;

export function classify(desc, cents) {
  const lender = LENDER.test(desc) && !NOT_A_LENDER.test(desc);
  if (cents < 0) return BOUNCED.test(desc) ? 'nsf' : lender ? 'advance' : 'cost';
  if (OWNER_MONEY.test(desc)) return 'notsale';
  // Lenders next: "SQUARE LOANS" is borrowed money even though Square also pays out sales.
  if (lender) return 'funding';
  if (NOT_A_SALE.test(desc)) return 'notsale';
  return CARD_SALES.test(desc) ? 'sale' : 'unsure';
}
