# Midfix specification (v1)

Midfix is a five-minute fix for stablecoin currency exchange. A business says what must arrive and the most it
will pay. Orders in the same five minutes settle together at one published euro price.

## Terms

| Term | Meaning |
|---|---|
| EUR token, USD token | Two 7-decimal tokens, for example EURC and USDC |
| `D` | 10^14, the price scale of the oracle |
| `p` | Oracle price: US dollars per euro, times `D` |
| `PPM` | 1,000,000. Fees and spreads are in parts per million |
| `S` | The reserve's spread, fixed when the desk is created |
| `F` | The standby fee rate, fixed when the desk is created |
| Reserve | One address that funds the desk. It backs every accepted order in full |

`ceil(a / b)` is integer division rounded up. All amounts are integers in the token's smallest unit.

## Orders

An order is `want` (an exact amount of one token), `max_pay` (the most of the other token, fee included), an `owner`
who pays, and a `to` address that receives. The owner deposits `max_pay` when placing it.

- `fee = ceil(max_pay * F / PPM)`, and `budget = max_pay - fee`.
- An EUR order wants euros and pays dollars. A USD order wants dollars and pays euros.
- The bound of an order at price `p` is the most it can cost:
  - EUR order: `bound = ceil(want * p * (PPM + S) / (D * PPM)) + 2`
  - USD order: `bound = ceil(want * D * (PPM + S) / (p * PPM)) + 2`
- Placing needs a recent oracle price `p0` and `budget >= bound(p0)`. Otherwise the order is refused.
- Placing locks `want` from the reserve's free balance. If there is not enough, the order is refused.
  So every accepted order is covered.

## Batches

The oracle publishes one price per `period`, which the desk takes from the oracle (300 s at Reflector), labelled with a multiple of `period`. A batch is named by the
label `T` of the price it will settle at. It accepts orders while `T - period - lead <= now < T - lead`.
So the price it settles at does not exist while orders can still arrive.

`Open -> Auction -> Done`, `Open -> Done`, or `Open -> Void`.

## clear(T)

Anyone may call it once `now >= T`.

1. Ask the oracle for the price labelled exactly `T`. A failed call counts as no price.
2. No price yet: the call fails and can be retried. From `T + grace` on the batch becomes Void, even if a price
   exists: by then it is too old to trade at, and waiting must not be worth anything to anyone.
3. If `p` differs from the batch's reference price (the oracle price when its first order arrived) by more than
   `max_move` parts per million, the batch becomes Void.
4. An order is eligible if `budget >= bound(p)`. Other orders are priced out: they get `budget` back.
5. Let `E` be the sum of `want` over eligible EUR orders and `U` the sum over eligible USD orders.
6. If `E * p > U * D`, euros are short:
   - each USD order pays `ceil(want * D / p)` euros. Let `X` be the total.
   - remainder `R = max(E - X, 0)` euros. Surplus euros `max(X - E, 0)` go to the reserve.
   - full cost of the remainder at spread `s`: `C(s) = ceil(R * p * (PPM + s) / (D * PPM))` dollars.
   - each EUR order pays `ceil((U + C) * want / E)` dollars.
7. Otherwise dollars are short or the batch is balanced:
   - each EUR order pays `ceil(want * p / D)` dollars. Let `X` be the total.
   - remainder `R = max(U - X, 0)` dollars. Surplus dollars go to the reserve.
   - `C(s) = ceil(R * D * (PPM + s) / (p * PPM))` euros.
   - each USD order pays `ceil((E + C) * want / U)` euros.
8. If `R = 0` the batch is Done. Otherwise it is in Auction, starting now.
9. All reserve locks of this batch are released except `R`.

## The auction

For `auction_secs`, anyone may deliver the whole remainder `R` and receive `C(s)`, where `s` rises in a straight line
from 0 to `S`, in whole parts per million. The first taker wins. Afterwards anyone may call `settle`, and the reserve delivers `R` for `C(S)`.

## Payouts

- Eligible order: `want` goes to `to`. `budget - paid` goes back to `owner`.
- Priced-out order: `budget` goes back to `owner`. The standby fee is kept, because the reserve was locked for it.
- Void batch: `max_pay` goes back to `owner`, fee included.
- Anyone may trigger a payout. Money only ever goes to the order's own addresses. One blocked address cannot stop
  another order, and cannot stop the other half of its own order.
- Until `want` is delivered, the owner can redirect it to another address.

## Reserve

The reserve deposits, and withdraws only what is free. It earns standby fees, fill income and rounding dust. It cannot
change the terms, touch a locked amount, or refuse a covered order. There is no admin and no upgrade path.

## Rules that must always hold

1. The desk's balance of each token equals: reserve free + reserve locked + everything still owed to orders.
2. An eligible order receives exactly `want` and pays at most `max_pay`.
3. Everyone on the same side of a batch pays the same rate, between the mid price and the reserve's price. Rounding
   can move a payment by at most two units, plus the worth of one unit for every opposite order.
4. Reserve balances never go negative, and withdrawals never touch locked amounts.
5. Every batch can always reach Done or Void, whatever the oracle does.
