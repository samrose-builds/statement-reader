# Statement reader

Reads a business bank statement and works out what a lender needs to know: how much of the money coming in is really sales, which cash advances are already being paid, and whether the file was changed.

![A sample statement marked with highlighter colors, and a changed balance circled in red](screenshot.png)

The page marks up the statement like a person with highlighters would: orange for borrowed money, blue for transfers and refunds, pink for advance payments, yellow for deposits someone still has to decide on.

## What it does

- **Separates real sales from everything else.** Loans, transfers and refunds come off the total.
- **Finds existing advances.** It groups repeat lender payments and shows how often they're paid and what share of sales they take.
- **Catches changed files.** Every balance must equal the one before it plus the transaction. If one doesn't, it shows the line and what the balance should be. When a statement only prints opening and closing balances, it checks that the lines add up to them.
- **Reads CSV exports and text PDFs** in several bank layouts, with or without a balance on each line. You can open several months at once.
- **Sorts deposits in groups.** Every Zelle payment, for example, can be counted with one choice, then changed line by line.
- **Leaves the decision to a person.** An unclear deposit isn't counted as a sale until someone says so.

## How deposits get sorted

1. **Rules** answer when the wording is clear, like `STRIPE PAYOUT` or `MERIDIAN FUNDING GROUP`.
2. **Claude** looks at the rest. It gets only the description and amount, and gives a label and a reason. It can answer "unsure".
3. **A person** accepts or changes the label. Claude never edits an amount or a total.

## How accurate it is

I scored it on 60 labeled deposits written after the rules were finished. Later fixes to the rules didn't change the score. 50 have a clear answer and 10 are too vague to call.

| | Clear deposits sorted | Wrong labels | Vague ones left for a person |
|---|---|---|---|
| Rules only | 20 of 50 | 0 | 10 of 10 |
| Rules and Claude Haiku | 49 of 50 | 0 | 10 of 10 |
| Rules and Claude Sonnet | 50 of 50 | 0 | 10 of 10 |

An earlier set of 95 caught six wrong labels, all from the rules. For example, they treated `STRIPE TRANSFER` as a transfer between accounts. That's why "transfer" alone no longer decides anything.

**These descriptions are invented,** and real ones will be messier, so expect a lower score on live data. The full results are in [eval](eval).

The tests also check that the PDFs match their CSVs line for line, that totals match an answer key made separately, and that a changed or missing line is caught.

## Run it

Needs Node 22 or newer.

```
npm install
npm start     # opens on http://localhost:4173
npm test
npm run eval  # needs Claude Code, signed in
```

The page shows saved Claude suggestions for the sample cafe. For another statement, run `node tools/suggest.js your-file.csv out.json`. That sends the unclear descriptions and amounts to Claude. Everything else stays on your computer.

## Limits

- Scanned PDFs don't work, because they have no text to read.
- The PDFs it's been tested on are real Chase personal checking statements and layouts I made myself. Other banks may not work yet.
- Claude's suggestions only show for the sample. For your own files, the page uses the rules and your choices.
- The balance check can't see a change to the very first line unless the statement prints an opening balance, and a file with no balances can't be checked at all.
- It only finds edits that break the math. Someone who also recalculates every balance would get past it, so it doesn't replace getting statements from the bank.
- This helps someone review a file. It doesn't approve or decline anyone.

## How it was built

I built this with Claude Code: I chose what it should do and how to check it, and Claude wrote most of the code. Every business and person in the samples is made up. PDF reading uses [PDF.js](https://mozilla.github.io/pdf.js/) (Apache 2.0).
