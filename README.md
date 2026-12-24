# Midfix

**The five-minute euro fix for stablecoins on Stellar.** Say what must arrive and the most you will pay. Every five
minutes, orders settle together at one published price. Businesses going opposite ways trade with each other at the
middle price, and a funded reserve delivers whatever is missing.

Built for Stellar Hacks: Full Orbit. It runs on **Stellar testnet** with test tokens. It has not been audited.

![A batch in the web app: 60% of the order is matched with another business](docs/app.jpg)

## The problem

A company paying staff in euros from a dollar balance needs an exact amount to arrive. On Stellar, a large conversion
moves the price. This is what converting really cost on mainnet on 24 December 2026 at 12:16 UTC, compared with the euro
price published at that moment (negative is better than the published price):

| Convert | Classic exchange, best single path | Aquarius pools | Midfix, no match | Midfix, half matched | Midfix, all matched |
|---|---|---|---|---|---|
| 10,000 USDC to EURC | **-0.06%** | 0.27% | 0.22% | 0.12% | 0.02% |
| 50,000 USDC to EURC | **0.05%** | 15.98% | 0.22% | 0.12% | 0.02% |
| 100,000 USDC to EURC | 14.59% | 27.52% | **0.22%** | 0.12% | 0.02% |
| 10,000 EURC to USDC | 0.38% | 0.97% | **0.22%** | 0.12% | 0.02% |
| 50,000 EURC to USDC | 0.59% | 17.25% | **0.22%** | 0.12% | 0.02% |
| 100,000 EURC to USDC | 42.51% | 29.16% | **0.22%** | 0.12% | 0.02% |

Bold is the cheapest without a match. So Midfix is **not** the cheapest way to buy up to 50,000 euros. It wins on large
amounts, on selling euros, and whenever orders match. Midfix's numbers are its fixed terms (0.2% spread, 0.02% fee), for
orders its reserve can cover. Run `node scripts/compare.ts` to measure again now. Curve and Soroswap are not included.

Meanwhile somebody else needs dollars and holds euros. They never meet. Banks solved this long ago: they collect
orders and trade them all at one daily [fix](https://www.fca.org.uk/publication/occasional-papers/occasional-paper-46.pdf).
Midfix does it every five minutes, in a contract, with no bank in the middle.

**Who it is for:** payroll and remittance companies that must deliver an exact amount in the other currency.

## See it work

You need Node 22.18 or later. No wallet, no keys and no Rust.

```bash
npm ci && npm run demo
```

In about two and a half minutes this creates new accounts and a new desk on testnet, and plays three stories. It checks
every balance to the last unit and prints a link for every step.

| Story | What it shows | Example transaction |
|---|---|---|
| Match | Payroll wants 10,000 euros, an importer wants 6,480 dollars. They trade 6,000 euros with each other at mid. A bidder brings the rest | [matched](https://stellar.expert/explorer/testnet/tx/8fb8a54f6311251da09d2850f1b646601e2b94fe8f12822c252879e6a07ee42a), [filled](https://stellar.expert/explorer/testnet/tx/942095806c1d384665f8d1088d8d853b35f9b4db1c3613e26a159d3b5089dce1) |
| Backstop | Nobody else is there. The reserve still delivers all 5,000 euros, 0.2% over mid | [delivered](https://stellar.expert/explorer/testnet/tx/580f0fb64a2c8e3efaaefe268d9af392a9bcca529e9de00829d7ee3f235960b6) |
| Silence | The price feed dies. Everyone gets everything back, fee included | [refunded](https://stellar.expert/explorer/testnet/tx/83558d40650de4d6ded301133842d833cb56e52dc840f589dc186f25a64df63d) |

The web app uses the public desk, with Reflector's real euro price:

```bash
npm ci && npm run dev
```

Open http://localhost:5178. The page makes a test account for you. You can also play the business on the other side, or
fill the gap in the auction.

## How a batch works

1. **Order.** You name the exact amount that must arrive and the most you will pay, and deposit that. The contract sets
   aside the full amount from the reserve. If it cannot, it refuses the order. So every accepted order is covered.
2. **Close.** Orders close one minute before the price is made. Nobody can order at a price they have already seen.
3. **Price.** The batch settles at the one Reflector price with its label. Not the latest one, not a similar one.
4. **Match.** Opposite orders trade at that price, with no spread.
5. **Gap.** What is left goes to a one-minute auction. The reward rises from zero to 0.2%, and the first taker delivers.
   If nobody comes, the reserve delivers at 0.2%.
6. **Payout.** The exact amount goes to the recipient, and what was not spent goes back. Anyone can trigger every step.

You pay a 0.02% fee for guaranteed cover. If your limit is passed you get your money back minus that fee. If the price is
missing, jumps more than 2%, or nobody settles within 15 minutes, you get everything back.

The exact rules, including rounding, are in [docs/SPEC.md](docs/SPEC.md).

## What is live

| | Address on testnet |
|---|---|
| Desk | [`CBF3B5UL…VNFZH`](https://stellar.expert/explorer/testnet/contract/CBF3B5ULBSPIW3I74XEWFABGOTGJQYB24HNNOIOS75TPGMAUPHGVNFZH) |
| Price | [Reflector's fiat feed](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) |
| Tokens | Two test tokens anyone can mint. The contract tests use real Stellar Asset Contracts, the kind USDC and EURC are |

All addresses are in [deployments/testnet.json](deployments/testnet.json). The desk takes any two 7-decimal tokens.

## How it is tested

| Check | Where |
|---|---|
| 31 contract tests: every rule, every refusal, who may call what, and the largest amounts at both ends of the price range | [test.rs](contracts/midfix/src/test.rs) |
| 6,000 random sequences of orders, prices, outages, fills and withdrawals. After **every step** the desk must hold exactly what it owes, to the last unit | `random_sequences` in the same file. `SEQUENCES=12000` searches 48,000, which also passes |
| 400 batches compared with a second implementation, written from the spec alone by a different AI model | [reference.py](tools/reference.py), [vectors.txt](contracts/midfix/src/vectors.txt) |
| 14 bugs planted on purpose, to test the tests. Some got through at first, which led to better tests. All 14 are now caught | `python3 tools/plant_bugs.py`, [source](tools/plant_bugs.py) |
| A full batch of 32 orders from 8 accounts at once, on testnet: 26 KB written and 19 million instructions, including the spare room the client asks for | [stress.ts](scripts/stress.ts), [transaction](https://stellar.expert/explorer/testnet/tx/9aa8bc0c42bf25e89e4ce381ba54c82d7019b90fbe8944cc5d0de179b810e790) |

```bash
cargo test --manifest-path contracts/Cargo.toml
```

A longer random search once broke a rule about one run in several: a payment came out a few ten-millionths under the mid
price. The money was exact, but the rule was wrong about rounding. The exact limit is now in the spec and has its own test.

Testing on a real network paid off too: two orders in the same few seconds used to collide, because a Stellar transaction
declares its size before it runs. The client now leaves room for a full batch (`leaveRoom` in
[midfix.ts](web/src/midfix.ts)).

## Limits

- **Nobody uses it yet.** I found no evidence that companies trade both ways on Stellar today. Euro volume on the classic
  exchange is roughly 40,000 to 210,000 a day. Without opposite orders you pay the reserve's 0.2%.
- **One reserve per desk.** It must keep enough of both tokens. It cannot change the terms or refuse a covered order.
- **The token is not the euro.** The table shows EURC trading below the published euro price. If that gap grows past the
  0.2% spread, traders can buy EURC elsewhere and sell it to the reserve. A real reserve must be able to redeem EURC.
- **One price source.** The desk checks the label, the age and the size of the move, but trusts Reflector's euro price.
  It also assumes a dollar token is worth a dollar and a euro token a euro.
- **Issuer powers stay.** An issuer that can freeze or claw back a token can do so inside the desk.
- **A batch can be crowded out.** It takes 32 orders. The smallest order is 100, so filling a batch takes 3,200 tokens
  and costs a fee of about 0.64. A desk for real money needs a higher minimum.
- **Every step needs a caller.** The web page does it for your own batch, `npm run keeper` does it for all.
- The app uses a test account in your browser. It does not connect to wallets yet.

## Where things are

| Path | What |
|---|---|
| [contracts/midfix](contracts/midfix/src) | The desk. `math.rs` prices, `lib.rs` moves money, `oracle.rs` reads the price |
| [contracts/mock-oracle](contracts/mock-oracle/src/lib.rs), [test-token](contracts/test-token/src/lib.rs) | Only for tests and the demo |
| [scripts](scripts) | Demo, keeper, stress test, deployment |
| [web](web/src) | The app |
| [AGENTS.md](AGENTS.md) | Short instructions for coding agents |

## Credits

Written during the hackathon with AI models: Claude wrote the code, Antigravity wrote the reference model, and Codex
reviewed the contract. No code was copied from other projects. These ETHGlobal projects inspired the design:
[Clearing Bell](https://ethglobal.com/showcase/clearing-bell-5yqt5) (timed batches),
[DepthCommit](https://github.com/gunrflxtion/depthcommit) (liquidity committed in advance) and
[Nette-fi](https://ethglobal.com/showcase/nette-fi-rhf52) (netting payroll). MIT licence.
