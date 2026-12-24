"""Writes random batches and the reference model's answers to contracts/midfix/src/vectors.txt.

Run: python3 tools/make_vectors.py. The seed is fixed, so the file only changes when the maths does.
"""
import random
from pathlib import Path

from reference import D, PPM, clear

OUT = Path(__file__).resolve().parent.parent / "contracts/midfix/src/vectors.txt"
S, F, AUCTION = 2000, 200, 60
rng = random.Random(20261224)


def amount():
    """Everyday sizes, awkward sizes and the extremes."""
    kind = rng.random()
    if kind < 0.6:
        return rng.randint(10, 500_000) * 10**7
    if kind < 0.9:
        return rng.randint(10**8, 10**13)
    return rng.choice([10**8, 10**8 + 1, 10**15, 10**15 - 1])


def least_max_pay(side, want, p):
    """The smallest max_pay the desk accepts at price p, straight from the spec."""
    if side == "EUR":
        bound = -(-want * p * (PPM + S) // (D * PPM)) + 2
    else:
        bound = -(-want * D * (PPM + S) // (p * PPM)) + 2
    return -(-bound * PPM // (PPM - F))


def nearly_balanced(orders, p):
    """Adds the order that cancels the others out to within a few units, where rounding matters most."""
    eur = sum(o["want"] for o in orders if o["side"] == "EUR")
    usd = sum(o["want"] for o in orders if o["side"] == "USD")
    orders = [dict(o, max_pay=2 * least_max_pay(o["side"], o["want"], p)) for o in orders]
    off = rng.randint(-3, 3)
    if eur * p > usd * D:
        side, want = "USD", eur * p // D - usd + off
    else:
        side, want = "EUR", usd * D // p - eur + off
    if 10**8 <= want <= 10**15:
        orders.append({"side": side, "want": want, "max_pay": 2 * least_max_pay(side, want, p)})
    return orders


def main():
    lines = []
    for _ in range(400):
        p0 = rng.randint(int(0.8 * D), int(1.4 * D))
        p = p0 + p0 * rng.randint(-15_000, 15_000) // PPM  # inside the 2% limit
        elapsed = rng.choice([0, 1, 7, 30, 59, 60])  # 60: nobody bid, the reserve settles
        orders = []
        for _ in range(rng.choice([1, 2, 3, 5, 8, 32])):
            side = rng.choice(["EUR", "USD"])
            want = amount()
            slack = rng.choice([0, 0, 1, rng.randint(0, 20_000)])
            least = least_max_pay(side, want, p0)
            orders.append({"side": side, "want": want, "max_pay": least + least * slack // PPM})
        if rng.random() < 0.4:
            orders = nearly_balanced(orders[:31], p)
        r = clear(p, S, F, orders, S * elapsed // AUCTION)
        lines.append(f"B {p0} {p} {elapsed} {r['short']} {r['R']} {r['C']}")
        for o, a in zip(orders, r["orders"]):
            lines.append(f"O {o['side']} {o['want']} {o['max_pay']} {int(a['eligible'])} {a['pays']} {a['refund']}")
    OUT.write_text("\n".join(lines) + "\n")
    print(f"{len(lines)} lines in {OUT}")


if __name__ == "__main__":
    main()
