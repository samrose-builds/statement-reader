// Decides what each transaction is, from its description alone.
// The rules only answer when the wording is clear. Everything else is 'unsure',
// which never counts as sales until Claude suggests a label and a person accepts it.

export const DEPOSIT_KINDS = ['sale', 'funding', 'notsale', 'unsure'];

const NOT_A_LENDER = /\b(capital one|advance auto|capital (grille|city|electric|metro))\b/i;
const LENDER = /\b(capital|funding|advance|lending|loans?|merchant cash|factoring|receivables|financing|mca|funded|cash adv|line of credit|loc draw|credit line|parafin|celtic ?bank|webbank|wayflyer|pipe adv)\b/i;
// Funders whose names give nothing away. Repeated payments to a name that isn't here are caught in statement.js.
const FUNDERS = /\b(on ?deck|credibly|kapitus|libertas|fundbox|bluevine|rapid finance|forward financing|fora financial|can cap|mantis|everest business|national funding|reliant|cfg merchant|kalamata|yellowstone|vox funding|expansion cap|bizfi|torro|headway|greenbox|mulligan)\b/i;
// Ordinary debt: worth knowing about, but not a claim on daily sales.
const DEBT = /\b(sba|eidl|mortgage|auto (loan|fin\w*)|(ford|toyota|honda|gm|ally|nissan|hyundai|bmw|mercedes)\b.*\b(loan|credit|fin\w*|pmt|payment)|student (loan|ln)|equipment (loan|finance|lease)|loan (pmt|payment) to)\b/i;
const RETURNED = /\b(return(ed|s)?|reversal|reversed|rtn|refund)\b/i;
const OWNER_MONEY = /\b(owner|shareholder|member)\b.*\b(contribution|draw)\b|\bowner\b.*\bdeposit\b/i;
// "Transfer" alone is not enough: Stripe, PayPal and overdraft lines all use the word.
const NOT_A_SALE = /\b(transfer|xfer) from (sav|chk|check|payroll|personal)|\b(refund|reversal|returned|tax ref|interest|cash ?back|insurance claim|deposit correction|cash reward|purchase return|acct ?verify|payroll)\b/i;
// Wires and transfers can carry a processor's name without being its payout.
const COULD_BE_ANYTHING = /\b(wire|zelle|transfer from|savings|financial services)\b/i;
const CARD_SALES = /^square\b|\bsquare(?= (inc|dep|payout|sq|\d))|\b(stripe|shopify|toast|clover|doordash|grubhub|uber ?eats|bankcard|merch(ant)? (dep|settlement)|pos deposit|american express settlement|worldpay|heartland|adyen|authnet|authorize\.?net|global payments?|tsys|first data|fiserv|elavon|paymentech|cardconnect|braintree|merchant services)\b/i;
const BOUNCED = /\b(nsf|insufficient|overdraft|returned item)\b/i;

// Some funder names are also people's names, so they don't count on a person-to-person payment.
export const isFunder = (desc) => (LENDER.test(desc) || (FUNDERS.test(desc) && !/\b(zelle|venmo|interest)\b/i.test(desc))) && !NOT_A_LENDER.test(desc);

export function classify(desc, cents) {
  const funder = isFunder(desc);
  if (cents < 0) return BOUNCED.test(desc) ? 'nsf' : DEBT.test(desc) ? 'debt' : funder ? 'advance' : 'cost';
  if (OWNER_MONEY.test(desc)) return 'notsale';
  // A funder's payment coming back is a missed payment, not new money.
  if (RETURNED.test(desc)) return funder ? 'missed' : 'notsale';
  // Funders before processors: "SQUARE LOANS" is an advance even though Square also pays out sales.
  if (funder || DEBT.test(desc)) return 'funding';
  if (NOT_A_SALE.test(desc)) return 'notsale';
  return CARD_SALES.test(desc) && !COULD_BE_ANYTHING.test(desc) ? 'sale' : 'unsure';
}
