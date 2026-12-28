"""Makes the sample statements. Every business, person and lender in them is invented.

Each transaction is created with its right answer, so the tests compare the reader
with the truth instead of with its own output. Needs: pip install reportlab
"""
import csv, datetime as dt, json, random
from collections import defaultdict
from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parent.parent / "samples"
D = dt.date
# Banks post nothing on weekends or these holidays, so whatever falls on one posts the next business day.
HOLIDAYS = {D(2026, 9, 7), D(2026, 10, 12), D(2026, 11, 11), D(2026, 11, 26)}


def cafe():
    rng, rows, bal = random.Random(11), [], 412_230

    def add(day, desc, cents, kind):
        nonlocal bal
        bal += cents
        rows.append(dict(day=day, desc=desc, amount=cents, balance=bal, kind=kind))

    bills = {1: ("HARBOR ST PROPERTIES RENT", 420_000), 5: ("GULF COAST ELECTRIC", 61_240),
             12: ("CEDAR MUTUAL INSURANCE", 38_900), 20: ("CITY WATER UTILITY", 17_415)}
    once = {D(2026, 9, 11): ("NORTHPEAK CAPITAL FUNDING", 1_500_000, "funding"),
            D(2026, 9, 18): ("ZELLE FROM M ORTEGA CATERING INV 118", 64_000, "sale"),
            D(2026, 9, 24): ("ONLINE TRANSFER FROM SAVINGS", 150_000, "notsale"),
            D(2026, 10, 2): ("ZELLE FROM J HARGROVE", 200_000, "unsure"),
            D(2026, 10, 8): ("ONLINE TRANSFER FROM SAVINGS", 250_000, "notsale"),
            D(2026, 10, 15): ("SWIFTWELL FUNDING ADVANCE", 800_000, "funding"),
            D(2026, 10, 22): ("ACH CREDIT TIDEWATER EVENTS PAYOUT BOOTH SALES", 91_550, "sale"),
            D(2026, 11, 4): ("MOBILE CHECK DEPOSIT", 175_000, "unsure"),
            D(2026, 11, 5): ("EQUIPMENT PURCHASE ESPRESSO CO", -640_000, "cost"),
            D(2026, 11, 10): ("BAYLINE FOODS REFUND", 32_000, "notsale"),
            D(2026, 11, 17): ("IRS TREAS 310 CREDIT", 48_800, "notsale")}
    day, waiting, takings = D(2026, 9, 1), [], 0
    while day <= D(2026, 11, 30):
        w = day.weekday()
        takings += rng.randint(92_000, 138_000)
        if w == 2:
            waiting.append(("DOORDASH INC PAYOUT", rng.randint(41_000, 79_000), "sale"))
        if day.day in bills:
            waiting.append((bills[day.day][0], -bills[day.day][1], "cost"))
        if day in once:
            waiting.append(once[day])
        if w < 5 and day not in HOLIDAYS:
            start = len(rows)
            add(day, "SQUARE INC DEPOSIT", takings, "sale")
            takings = 0
            if day >= D(2026, 9, 14):
                add(day, "NORTHPEAK CAPITAL ACH DAILY", -18_900, "advance")
            if w == 4:
                add(day, "BAYLINE FOODS WHOLESALE", -rng.randint(345_000, 435_000), "cost")
                if day >= D(2026, 10, 16):
                    add(day, "SWIFTWELL FUNDING WEEKLY ACH", -61_500, "advance")
                if day.isocalendar()[1] % 2 == 0:
                    add(day, "GUSTO PAYROLL", -rng.randint(780_000, 880_000), "cost")
            for item in waiting:
                add(day, *item)
            waiting = []
            if bal < 0 and len(rows) > start:
                add(day, "OVERDRAFT ITEM FEE", -3_500, "nsf")
        day += dt.timedelta(1)
    return rows


def shop():
    """A short statement that crosses a new year, printed with no year on each line."""
    rows, bal = [], 250_000
    for day, desc, cents, kind in [
        (D(2025, 12, 17), "STRIPE PAYOUT", 182_350, "sale"), (D(2025, 12, 22), "CAPITAL ONE CARD PAYMENT", -90_000, "cost"),
        (D(2025, 12, 29), "SHOPIFY CAPITAL FUNDS", 500_000, "funding"), (D(2026, 1, 2), "ADVANCE AUTO PARTS 4471", -6_425, "cost"),
        (D(2026, 1, 6), "STRIPE PAYOUT", 143_975, "sale"), (D(2026, 1, 12), "SHOPIFY CAPITAL REMITTANCE", -24_000, "advance")]:
        bal += cents
        rows.append(dict(day=day, desc=desc, amount=cents, balance=bal, kind=kind))
    return rows


money = lambda c: f"{abs(c) / 100:,.2f}"


def write_csv(rows, name):
    with open(OUT / name, "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["Date", "Description", "Amount", "Balance"])
        w.writerows([r["day"].strftime("%m/%d/%Y"), r["desc"], f'{r["amount"] / 100:.2f}', f'{r["balance"] / 100:.2f}'] for r in rows)


def write_pdf(rows, name, title, split):
    """split=False: one signed Amount column. split=True: separate columns, no year, wrapped text."""
    c = canvas.Canvas(str(OUT / name), pagesize=letter, invariant=1)
    wide, rows = (30 if split else 60), list(rows)
    page, period = 0, f'{rows[0]["day"]:%m/%d/%Y} to {rows[-1]["day"]:%m/%d/%Y}'
    while rows:
        page += 1
        c.setFont("Helvetica-Bold", 13); c.drawString(48, 744, title)
        c.setFont("Helvetica", 9); c.drawString(48, 728, f"Business checking    Statement period {period}")
        c.setFont("Helvetica-Bold", 9)
        c.drawString(48, 700, "Date"); c.drawString(110, 700, "Description")
        for x, head in ([(390, "Deposits"), (475, "Withdrawals")] if split else [(475, "Amount")]) + [(560, "Balance")]:
            c.drawRightString(x, 700, head)
        c.setFont("Helvetica", 9)
        y = 684
        while rows and y > 70:
            r = rows.pop(0)
            c.drawString(48, y, r["day"].strftime("%m/%d" if split else "%m/%d/%Y"))
            words, first = r["desc"].split(), ""
            while words and len(first) + len(words[0]) < wide:
                first = f"{first} {words.pop(0)}".strip()
            c.drawString(110, y, first)
            if split:
                c.drawRightString(390 if r["amount"] > 0 else 475, y, money(r["amount"]))
            else:
                c.drawRightString(475, y, ("-" if r["amount"] < 0 else "") + "$" + money(r["amount"]))
            c.drawRightString(560, y, ("-" if r["balance"] < 0 else "") + money(r["balance"]))
            if words:
                y -= 11
                c.drawString(110, y, " ".join(words))
            y -= 14
        c.drawString(48, 40, f"Page {page}. Sample statement for testing. Not a real account."); c.showPage()
    c.save()


def write_sections(rows, name, title):
    """Deposits and withdrawals in separate sections, with no balance on each line."""
    c = canvas.Canvas(str(OUT / name), pagesize=letter, invariant=1)
    up, down = [r for r in rows if r["amount"] > 0], [r for r in rows if r["amount"] < 0]
    start, y = rows[0]["balance"] - rows[0]["amount"], 744
    def text(x, s, right=False):
        (c.drawRightString if right else c.drawString)(x, y, s)
    c.setFont("Helvetica", 9)
    text(48, title); text(560, f'{rows[0]["day"]:%B %d, %Y} through {rows[-1]["day"]:%B %d, %Y}', True); y -= 30
    text(48, "CHECKING SUMMARY"); y -= 16
    for label, cents in [("Beginning Balance", start), ("Deposits and Additions", sum(r["amount"] for r in up)),
                         ("Electronic Withdrawals", sum(r["amount"] for r in down)), ("Ending Balance", rows[-1]["balance"])]:
        text(48, label); text(560, ("-" if cents < 0 else "") + "$" + money(cents), True); y -= 14
    for head, part in (("DEPOSITS AND ADDITIONS", up), ("ELECTRONIC WITHDRAWALS", down)):
        y -= 14; text(48, head); y -= 16
        text(48, "DATE"); text(110, "DESCRIPTION"); text(560, "AMOUNT", True); y -= 14
        for r in part:
            text(48, f'{r["day"]:%m/%d}'); text(110, r["desc"]); text(560, money(r["amount"]), True); y -= 14
        text(48, "Total " + head.title()); text(560, "$" + money(sum(r["amount"] for r in part)), True); y -= 14
    y -= 14; text(48, "DAILY ENDING BALANCE"); y -= 16
    text(48, "DATE"); text(560, "AMOUNT", True); y -= 14
    for r in rows:
        text(48, f'{r["day"]:%m/%d}'); text(560, money(r["balance"]), True); y -= 14
    text(48, "Sample statement for testing. Not a real account."); c.save()


def answers(rows):
    months, close, days = {}, defaultdict(int), []
    for r in rows:
        m = months.setdefault(f'{r["day"]:%Y-%m}', dict(deposits=0))
        m["deposits"] += max(r["amount"], 0)
        close[r["day"]] = r["balance"]
    day = rows[0]["day"]
    while day <= rows[-1]["day"]:
        days.append(close[day] if day in close else days[-1]); day += dt.timedelta(1)
    return dict(kinds=[r["kind"] for r in rows], months=months, average=sum(days) / len(days), below_zero=sum(d < 0 for d in days))


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    a, b = cafe(), shop()
    write_csv(a, "cafe.csv")
    tampered = [dict(r) for r in a]
    [r for r in tampered if r["desc"].startswith("SQUARE")][19]["amount"] += 200_000
    write_csv(tampered, "cafe-tampered.csv")
    write_pdf(a, "cafe-one-column.pdf", "Harbor Street Cafe LLC", False)
    write_pdf(a, "cafe-two-column.pdf", "Harbor Street Cafe LLC", True)
    write_sections(shop(), "shop-in-sections.pdf", "Juniper Lane Shop LLC")
    write_csv(b, "shop.csv"); write_pdf(b, "shop-over-new-year.pdf", "Juniper Lane Goods LLC", True)
    json.dump(dict(cafe=answers(a), shop=answers(b)), open(OUT / "answers.json", "w"), indent=1)
    print(len(a), "cafe lines;", {k: sum(r["kind"] == k for r in a) for k in sorted({r["kind"] for r in a})}, answers(a)["below_zero"], "days below zero")
