<p align="center"><img src="docs/images/hero.jpg" alt="Meet in the middle. Euros wanted on the left, dollars wanted on the right, joined at the price 1.0685." width="100%"></p>

# Midfix

[![ci](https://github.com/RxSinghETH/stellar/actions/workflows/ci.yml/badge.svg)](https://github.com/RxSinghETH/stellar/actions/workflows/ci.yml)

**A five-minute fix for euro and dollar stablecoins on Stellar.** A business says the exact amount that must arrive and
the most it will pay. Orders close, then one euro price is published. Opposite orders trade with each other at that
price. A bidder or the funded reserve delivers what is missing, for at most 0.2% over it.

It is for payroll and remittance teams that must land an exact amount in the other currency.

**[Watch the demo](docs/midfix-demo.mp4)**, two minutes with captions and no sound. It is one real batch on testnet, from order to payout.
Waiting is sped up, and marked where it is.

> Runs on Stellar testnet with test tokens. Not audited. Built for Stellar Hacks: Full Orbit, December 2026.

## Try it

**In the browser**, with no wallet. The page opens a test account for you. Or press *Connect Freighter*, with Freighter on
Test Net: the page adds test money, and your wallet approves one transaction, the order.

```bash
git clone https://github.com/RxSinghETH/stellar && cd stellar
npm ci && npm run dev        # http://localhost:5178
```

1. On **Convert**, press *Place order*. You are on the practice desk, where a batch takes 90 seconds.
2. Press *Order 6,400 USD as the other business*. Watch the two orders meet at the price.
3. Open the batch in the **Ledger**. Every step links to its transaction.

**In a terminal**, one command. It needs Node 22.18 or later, no keys and no Rust.

```bash
npm run demo                 # about two and a half minutes
```

It creates accounts and a desk, plays three stories, and checks every balance to the last unit.

| Story | What happens | On testnet |
|---|---|---|
| Match | Payroll wants 10,000 euros, an importer wants 6,480 dollars. They trade 6,000 euros at the middle price, and a bidder brings the rest | [matched](https://stellar.expert/explorer/testnet/tx/8fb8a54f6311251da09d2850f1b646601e2b94fe8f12822c252879e6a07ee42a), [gap delivered](https://stellar.expert/explorer/testnet/tx/942095806c1d384665f8d1088d8d853b35f9b4db1c3613e26a159d3b5089dce1) |
| Backstop | Nobody else is there. The reserve still delivers all 5,000 euros | [delivered](https://stellar.expert/explorer/testnet/tx/580f0fb64a2c8e3efaaefe268d9af392a9bcca529e9de00829d7ee3f235960b6) |
| Silence | The price feed goes quiet. Everyone gets everything back, fee included | [refunded](https://stellar.expert/explorer/testnet/tx/83558d40650de4d6ded301133842d833cb56e52dc840f589dc186f25a64df63d) |

![A settled batch: two orders, one price, and what each side paid](docs/images/ticket.jpg)

## The problem

Payroll in another currency needs an exact amount to arrive. On Stellar, a large conversion moves the price. This is what
converting **lost on mainnet** against the published euro price, measured on 24 December 2026 at 14:34 UTC
([data](docs/evidence/costs.json), [script](scripts/compare.ts)):

| Convert | Classic exchange, best single path | Aquarius pools |
|---|---|---|
| 10,000 USDC to EURC | 0.15% | 0.34% |
| 50,000 USDC to EURC | 0.70% | 15.93% |
| 100,000 USDC to EURC | 37.03% | 27.48% |
| 10,000 EURC to USDC | 0.11% | 0.90% |
| 50,000 EURC to USDC | 0.31% | 17.30% |
| 100,000 EURC to USDC | 25.45% | 29.20% |

Curve and Soroswap are not included. The numbers change by the minute, so run `npm run compare` for today's.

Small amounts are cheap there already. Large ones are not, and the two sides never see each other. Currency desks solved
this with a daily [fix](https://www.fca.org.uk/publication/occasional-papers/occasional-paper-46.pdf): collect orders, then
trade them all at one price. Midfix does that every five minutes, in a contract.

**What Midfix charges** is fixed by the contract, for any order its reserve can cover: 0.02% for cover, plus up to 0.2% on
the part nobody matched. So an order costs 0.02% when fully matched and
0.22% when not matched at all. Everyone on the same side of a batch pays the same rate. The side with the gap shares its
cost.

## How a batch works

| Time | Step | Why |
|---|---|---|
| −6:00 | Orders open. You name the exact amount and your limit, and deposit the limit | The reserve sets your full amount aside. If it cannot, the order is refused |
| −1:00 | Orders close | The price does not exist yet, so nobody can trade on it |
| 0:00 | Reflector publishes the euro price with this batch's label | The batch can use that price and no other |
| about +0:25 | Opposite orders trade at that price. The gap goes to auction | The reward rises from 0 to 0.2% in a minute. The first bidder delivers |
| a minute later | If nobody bid, the reserve delivers | Exact amounts arrive. What you did not spend comes back |

If the batch is not settled within 15 minutes, or the price moved more than 2% since the first order, everyone is
refunded in full, fee included. If the price passed only your limit, your order does not trade and you get your deposit
back minus the 0.02% fee.
Anyone can take any step, and money only goes to the addresses in the order. There is no admin and no upgrade path.

The exact rules, with rounding, are in [docs/SPEC.md](docs/SPEC.md).

## What is new here

Batches, committed liquidity and netting exist elsewhere ([credits](#credits)). What Midfix adds on Stellar:

- **A price that cannot be known or chosen.** Reflector labels each price with its time and never changes it. A batch
  names its label in advance, before that price exists. Nobody can pick a better moment to settle.
- **Exact amounts, covered from the start.** You order what must *arrive*. The contract takes an order only if its
  reserve could deliver all of it alone.
- **No price, no trade.** A dead, late or jumping feed ends in full refunds, never in a stuck or stale trade.

I searched the public descriptions of 867 hackathon entries on 24 December and found no other batch exchange or netting desk.

## Evidence for each criterion

| Criterion | What to check |
|---|---|
| Working product | `npm run demo`. The [live desk](https://stellar.expert/explorer/testnet/contract/CBF3B5ULBSPIW3I74XEWFABGOTGJQYB24HNNOIOS75TPGMAUPHGVNFZH) on testnet, settling at Reflector's price. The Ledger page, which reads every batch from the network |
| Innovation | The label rule in [`oracle.rs`](contracts/midfix/src/oracle.rs) and `clear` in [`lib.rs`](contracts/midfix/src/lib.rs) |
| Market fit | The measured costs above, and [the limits](#limits), which say where Midfix is not the best choice |
| Code quality | [CI](https://github.com/RxSinghETH/stellar/actions/workflows/ci.yml) runs the contract tests, the planted bugs, the unit tests, the lint and both builds on each push |

| Test | Result |
|---|---|
| [32 contract tests](contracts/midfix/src/test.rs), 4 of them random | 6,000 sequences of orders, outages, bids and withdrawals. After every step the desk holds exactly what it owes |
| [A second implementation](tools/reference.py) of the pricing, written from the spec by a different AI model | Agrees with the contract and the TypeScript on 400 batches |
| [Planted bugs](tools/plant_bugs.py), to test the tests | 14 of 14 are caught by fixed tests, with the random ones switched off |
| [85 unit tests](sdk/src) of the shared TypeScript | Pricing, batch phases, order checks and timing, amounts |
| [A full batch](scripts/stress.ts) of 32 orders from 8 accounts at once | [Settled on testnet](https://stellar.expert/explorer/testnet/tx/707840815a4772c5c462093ff04ca3a7bb907975afdf749f3921a1df904fb71e) |

```bash
npm test                     # shared TypeScript, seconds
npm run test:contracts       # contract, needs Rust
python3 tools/plant_bugs.py  # planted bugs, about 1.5 minutes
```

## Limits

- **No proven demand.** I found no evidence that companies trade both ways on Stellar today. Euro volume on the classic
  exchange was roughly 40,000 to 210,000 a day in December. Without opposite orders you pay the reserve's price.
- **Not the cheapest for small amounts.** At 10,000 the classic exchange lost 0.15%. An unmatched Midfix order costs 0.22%.
- **The reserve must be big enough.** It locks the full amount of every order until the price comes, so matches do not
  make it smaller. There is one reserve per desk.
- **One price source.** The desk checks the label, the age and the size of the move, but trusts Reflector's euro price.
- **A token is not its currency.** If EURC trades far below the euro, traders can sell it to the reserve. A real reserve
  needs to redeem EURC. An issuer that can freeze or claw back a token can do so inside the desk.
- **A batch can be crowded out.** It takes 32 orders of at least 100, so filling one costs about 0.64 euros or dollars in fees. A desk for
  real money needs a higher minimum.
- **Somebody must take each step.** The page does it for your own batch, and `npm run keeper` for all.
- **The practice desk's price is set by the page.** It copies Reflector's. Anyone can set it, which is fine for practice only.
- **Freighter is the only wallet.** I tested the app with a stand-in that speaks Freighter's page messages and signs with a
  test key, not yet with the extension itself.

## Where things are

| Path | What |
|---|---|
| [`contracts/midfix`](contracts/midfix/src) | The desk. `math.rs` prices, `oracle.rs` reads the price, `lib.rs` moves the money |
| [`sdk`](sdk/src) | Shared TypeScript: pricing, batch rules, transactions, history. Used by the app and the scripts |
| [`web`](web/src) | The app, in `pages`, `components` and `hooks`. The rules it shows live in `sdk` |
| [`scripts`](scripts) | Demo, keeper, stress test, cost measurement, deployment |
| [`tools`](tools) | The second implementation and the planted bugs |
| [`contracts/mock-oracle`](contracts/mock-oracle/src/lib.rs), [`test-token`](contracts/test-token/src/lib.rs) | For tests and the practice desk only |

## Credits

Written during the hackathon with AI models. Claude wrote the code. Antigravity wrote the second implementation. Codex
reviewed the contract and wrote the batch and order rules in `sdk`. No code was copied from other projects. Three ETHGlobal
projects inspired the design: [Clearing Bell](https://ethglobal.com/showcase/clearing-bell-5yqt5) (timed batches),
[DepthCommit](https://github.com/gunrflxtion/depthcommit) (liquidity committed in advance) and
[Nette-fi](https://ethglobal.com/showcase/nette-fi-rhf52) (netting payroll). MIT licence.
