"""A second implementation of the pricing in docs/SPEC.md, written from the spec alone by a different model
(Antigravity). tools/make_vectors.py uses it to cross-check the contract."""

D = 10**14
PPM = 1_000_000


def _ceil_div(a, b):
    if b <= 0:
        raise ValueError("denominator must be positive")
    return -(-a // b)


def clear(p, S, F, orders, s):
    if p <= 0:
        raise ValueError("oracle price p must be positive")
    if not (0 <= s <= S):
        raise ValueError("spread s must satisfy 0 <= s <= S")

    results = []
    eligible_eur = []
    eligible_usd = []
    E = 0
    U = 0

    for idx, order in enumerate(orders):
        side = order["side"]
        want = order["want"]
        max_pay = order["max_pay"]

        fee = _ceil_div(max_pay * F, PPM)
        budget = max_pay - fee

        if side == "EUR":
            bound = _ceil_div(want * p * (PPM + S), D * PPM) + 2
        elif side == "USD":
            bound = _ceil_div(want * D * (PPM + S), p * PPM) + 2
        else:
            raise ValueError(f"invalid side: {side!r}")

        eligible = budget >= bound
        results.append(
            {
                "eligible": eligible,
                "fee": fee,
                "budget": budget,
                "pays": 0,
                "refund": budget,
            }
        )

        if eligible:
            if side == "EUR":
                eligible_eur.append((idx, want))
                E += want
            else:
                eligible_usd.append((idx, want))
                U += want

    if E * p > U * D:
        short = "EUR"
        X = 0
        for idx, want in eligible_usd:
            pays = _ceil_div(want * D, p)
            X += pays
            results[idx]["pays"] = pays
            results[idx]["refund"] = results[idx]["budget"] - pays

        R = max(E - X, 0)
        surplus = max(X - E, 0)
        C = _ceil_div(R * p * (PPM + s), D * PPM)

        for idx, want in eligible_eur:
            pays = 0 if E == 0 else _ceil_div((U + C) * want, E)
            results[idx]["pays"] = pays
            results[idx]["refund"] = results[idx]["budget"] - pays
    else:
        short = "USD"
        X = 0
        for idx, want in eligible_eur:
            pays = _ceil_div(want * p, D)
            X += pays
            results[idx]["pays"] = pays
            results[idx]["refund"] = results[idx]["budget"] - pays

        R = max(U - X, 0)
        surplus = max(X - U, 0)
        C = _ceil_div(R * D * (PPM + s), p * PPM)

        for idx, want in eligible_usd:
            pays = 0 if U == 0 else _ceil_div((E + C) * want, U)
            results[idx]["pays"] = pays
            results[idx]["refund"] = results[idx]["budget"] - pays

    return {
        "short": short,
        "R": R,
        "C": C,
        "surplus": surplus,
        "orders": results,
    }
