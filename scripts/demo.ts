// The whole product in about two minutes, on Stellar testnet: npm run demo
// Every run creates new accounts and its own desk. No wallet, no keys and no Rust needed.
import assert from "node:assert/strict";
import {
  ONE, Side, Status, cost, formatAmount, newAccount, open, send, type Desk,
} from "../web/src/midfix.ts";
import { AUCTION, PRICE, balance, contractLink, customer, fastDesk, give, txLink, until } from "./fast-desk.ts";

const PERIOD = 45;
const FUNDS = 50_000n * ONE;
const eur = (n: bigint) => `${formatAmount(n)} EUR`;
const usd = (n: bigint) => `${formatAmount(n)} USD`;
const feeOn = (max: bigint) => (max * 200n + 999_999n) / 1_000_000n;
const started = Date.now();

function teller(story: string) {
  return (text: string, hash?: string) => {
    const time = `${Math.round((Date.now() - started) / 1000)}s`.padStart(5);
    console.log(`${time}  ${story.padEnd(9)}${text}${hash ? `\n${" ".repeat(16)}${txLink(hash)}` : ""}`);
  };
}

/** Payroll needs euros and an importer needs dollars. They trade with each other. A filler brings the rest. */
async function match() {
  const say = teller("match");
  const maxUsd = 11_000n * ONE, maxEur = 6_100n * ONE, wantEur = 10_000n * ONE, wantUsd = 6_480n * ONE;
  const [desk, payroll, importer, filler, staff, supplier] = await Promise.all([
    fastDesk(PERIOD, FUNDS), customer(Side.Eur, maxUsd), customer(Side.Usd, maxEur),
    newAccount(), newAccount(), newAccount(),
  ]);
  await give(Side.Eur, filler.publicKey(), 4_000n * ONE, filler);
  say(`desk ${contractLink(desk.id)}`);

  const label = await desk.openBatch(20);
  const [a, b] = await Promise.all([
    payroll.place(desk.id, wantEur, staff.publicKey()),
    importer.place(desk.id, wantUsd, supplier.publicKey()),
  ]);
  assert.deepEqual([a.batch, b.batch], [label, label]);
  say(`payroll wants exactly ${eur(wantEur)}, pays at most ${usd(maxUsd)}`, a.hash);
  say(`an importer wants exactly ${usd(wantUsd)}, pays at most ${eur(maxEur)}`, b.hash);

  await until(label);
  await desk.publish(label, PRICE);
  const cleared = await send(await desk.desk.clear({ label: BigInt(label) }));
  assert.equal(cleared.result.unwrap(), Status.Auction);
  say("orders closed, then the price came: 1.08. 6,000 EUR of the 10,000 is matched at mid", cleared.hash);

  const fills = await open<Desk>(desk.id, filler);
  const filled = await send(await fills.fill({ filler: filler.publicKey(), label: BigInt(label), min_receive: 4_320n * ONE }));
  const paid = filled.result.unwrap();
  say(`a filler delivers the missing 4,000 EUR for ${usd(paid)}, less than the reserve's ${usd(cost(Side.Eur, 4_000n * ONE, PRICE, 2_000n))}`, filled.hash);

  for (const { index } of [a, b]) (await send(await fills.pay_out({ label: BigInt(label), index }))).result.unwrap();
  assert.equal(await balance(Side.Eur, staff.publicKey()), wantEur);
  assert.equal(await balance(Side.Usd, supplier.publicKey()), wantUsd);
  const cost1 = 6_480n * ONE + paid;
  assert.equal(await balance(Side.Usd, payroll.key.publicKey()), maxUsd - feeOn(maxUsd) - cost1);
  assert.equal(await balance(Side.Eur, importer.key.publicKey()), maxEur - feeOn(maxEur) - 6_000n * ONE);
  assert.equal(await balance(Side.Usd, filler.publicKey()), paid);
  say(`staff got exactly ${eur(wantEur)}. Payroll paid ${usd(cost1)}, a rate of ${(Number(cost1) / Number(wantEur)).toFixed(5)}`);
  return "opposite orders met at the mid price and both sides got exactly what they asked for";
}

/** One order, nobody on the other side and nobody bidding. The reserve delivers. */
async function backstop() {
  const say = teller("backstop");
  const max = 5_600n * ONE, want = 5_000n * ONE;
  const [desk, payroll, staff] = await Promise.all([fastDesk(PERIOD, FUNDS), customer(Side.Eur, max), newAccount()]);
  const label = await desk.openBatch(20);
  const order = await payroll.place(desk.id, want, staff.publicKey());
  say(`payroll wants exactly ${eur(want)}. Nobody is on the other side`, order.hash);
  await until(label);
  await desk.publish(label, PRICE);
  const cleared = await send(await desk.desk.clear({ label: BigInt(label) }));
  assert.equal(cleared.result.unwrap(), Status.Auction);
  const start = Number((await desk.desk.batch({ label: BigInt(label) })).result!.auction_start);
  say("nobody bids in the auction", cleared.hash);
  await until(start + AUCTION + 6);
  const settled = await send(await desk.desk.settle({ label: BigInt(label) }));
  settled.result.unwrap();
  (await send(await desk.desk.pay_out({ label: BigInt(label), index: order.index }))).result.unwrap();
  const paid = cost(Side.Eur, want, PRICE, 2_000n);
  assert.equal(await balance(Side.Eur, staff.publicKey()), want);
  assert.equal(await balance(Side.Usd, payroll.key.publicKey()), max - feeOn(max) - paid);
  say(`the reserve delivers all ${eur(want)} for ${usd(paid)}, 0.2% over mid`, settled.hash);
  return "an accepted order was delivered in full with nobody else around";
}

/** The oracle never publishes. Everyone gets everything back, fee included. */
async function silence() {
  const say = teller("silence");
  const max = 1_200n * ONE;
  const [desk, payroll, staff] = await Promise.all([fastDesk(PERIOD, FUNDS), customer(Side.Eur, max), newAccount()]);
  const label = await desk.openBatch(20);
  const order = await payroll.place(desk.id, 1_000n * ONE, staff.publicKey());
  say("payroll orders, then the price feed goes quiet", order.hash);
  await until(label + PERIOD + 6);
  const cleared = await send(await desk.desk.clear({ label: BigInt(label) }));
  assert.equal(cleared.result.unwrap(), Status.Void);
  (await send(await desk.desk.pay_out({ label: BigInt(label), index: order.index }))).result.unwrap();
  assert.equal(await balance(Side.Usd, payroll.key.publicKey()), max);
  assert.equal((await desk.desk.reserve()).result.eur_free, FUNDS);
  say(`no price, no trade: all ${usd(max)} came back, fee included`, cleared.hash);
  return "a dead price feed cost nobody anything";
}

console.log("Midfix on Stellar testnet. Three stories run side by side, about two minutes.\n");
const results = await Promise.allSettled([match(), backstop(), silence()]);
console.log();
for (const r of results) console.log(r.status === "fulfilled" ? `PASS  ${r.value}` : `FAIL  ${r.reason?.stack ?? r.reason}`);
process.exit(results.every((r) => r.status === "fulfilled") ? 0 : 1);
