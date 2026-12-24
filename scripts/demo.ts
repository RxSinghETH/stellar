// The whole product in about two and a half minutes, on Stellar testnet: npm run demo
// Every run creates new accounts and its own desk. No wallet, no keys and no Rust needed.
import assert from "node:assert/strict";
import {
  balanceOf,
  connect,
  costOf,
  createAccount,
  type Desk,
  explorerLink,
  formatAmount,
  mint,
  Side,
  Status,
  sendOk,
  standbyFee,
  TOKEN,
} from "../sdk/src/index.ts";
import { AUCTION, createCustomer, deployPrivateDesk, PRICE, tokenOf, waitUntil } from "./lib/private-desk.ts";

const PERIOD = 45;
const ORDER_TIME = 20;
const FUNDS = 50_000n * TOKEN;
const STANDBY_PPM = 200;
const SPREAD_PPM = 2_000n;
/** Time for the ledger's clock to catch up with ours. */
const CLOCK_LAG = 6;

const started = Date.now();
const eur = (amount: bigint) => `${formatAmount(amount)} EUR`;
const usd = (amount: bigint) => `${formatAmount(amount)} USD`;
const holds = (side: Side, address: string) => balanceOf(tokenOf(side), address);

/** Prints each step of one story with its time and its transaction. */
function narrator(story: string) {
  return (text: string, hash?: string) => {
    const time = `${Math.round((Date.now() - started) / 1000)}s`.padStart(5);
    const link = hash ? `\n${" ".repeat(16)}${explorerLink("tx", hash)}` : "";
    console.log(`${time}  ${story.padEnd(9)}${text}${link}`);
  };
}

/** Payroll needs euros and an importer needs dollars. They trade with each other. A bidder brings the rest. */
async function match() {
  const say = narrator("match");
  const payrollMax = 11_000n * TOKEN;
  const payrollWant = 10_000n * TOKEN;
  const importerMax = 6_100n * TOKEN;
  const importerWant = 6_480n * TOKEN;
  const gap = 4_000n * TOKEN;
  const [desk, payroll, importer, bidder, staff, supplier] = await Promise.all([
    deployPrivateDesk(PERIOD, FUNDS),
    createCustomer(Side.Eur, payrollMax),
    createCustomer(Side.Usd, importerMax),
    createAccount(),
    createAccount(),
    createAccount(),
  ]);
  await mint(tokenOf(Side.Eur), bidder.publicKey(), gap, bidder);
  say(`desk ${explorerLink("contract", desk.id)}`);

  const label = await desk.openBatch(ORDER_TIME);
  const batch = { label: BigInt(label) };
  const [first, second] = await Promise.all([
    payroll.place(desk.id, payrollWant, staff.publicKey()),
    importer.place(desk.id, importerWant, supplier.publicKey()),
  ]);
  assert.deepEqual([first.batch, second.batch], [label, label]);
  say(`payroll wants exactly ${eur(payrollWant)}, pays at most ${usd(payrollMax)}`, first.hash);
  say(`an importer wants exactly ${usd(importerWant)}, pays at most ${eur(importerMax)}`, second.hash);

  await waitUntil(label);
  await desk.publish(label, PRICE);
  const cleared = await sendOk(await desk.client.clear(batch));
  assert.equal(cleared.result, Status.Auction);
  say("orders closed, then the price came: 1.08. 6,000 EUR of the 10,000 is matched at mid", cleared.hash);

  const bidding = await connect<Desk>(desk.id, bidder);
  const filled = await sendOk(
    await bidding.fill({ filler: bidder.publicKey(), ...batch, min_receive: 4_320n * TOKEN }),
  );
  const reservePrice = costOf(Side.Eur, gap, PRICE, SPREAD_PPM);
  say(
    `a bidder delivers the missing ${eur(gap)} for ${usd(filled.result)}, less than the reserve's ${usd(reservePrice)}`,
    filled.hash,
  );

  for (const { index } of [first, second]) await sendOk(await bidding.pay_out({ ...batch, index }));
  const payrollPaid = importerWant + filled.result;
  const importerPaid = 6_000n * TOKEN;
  assert.equal(await holds(Side.Eur, staff.publicKey()), payrollWant);
  assert.equal(await holds(Side.Usd, supplier.publicKey()), importerWant);
  assert.equal(await holds(Side.Usd, bidder.publicKey()), filled.result);
  assert.equal(await holds(Side.Usd, payroll.address), payrollMax - standbyFee(payrollMax, STANDBY_PPM) - payrollPaid);
  assert.equal(
    await holds(Side.Eur, importer.address),
    importerMax - standbyFee(importerMax, STANDBY_PPM) - importerPaid,
  );
  const rate = (Number(payrollPaid) / Number(payrollWant)).toFixed(5);
  say(`staff got exactly ${eur(payrollWant)}. Payroll paid ${usd(payrollPaid)}, a rate of ${rate}`);
  return "opposite orders met at the mid price and both sides got exactly what they asked for";
}

/** One order, nobody on the other side and nobody bidding. The reserve delivers. */
async function backstop() {
  const say = narrator("backstop");
  const maxPay = 5_600n * TOKEN;
  const want = 5_000n * TOKEN;
  const [desk, payroll, staff] = await Promise.all([
    deployPrivateDesk(PERIOD, FUNDS),
    createCustomer(Side.Eur, maxPay),
    createAccount(),
  ]);
  const label = await desk.openBatch(ORDER_TIME);
  const batch = { label: BigInt(label) };
  const order = await payroll.place(desk.id, want, staff.publicKey());
  say(`payroll wants exactly ${eur(want)}. Nobody is on the other side`, order.hash);

  await waitUntil(label);
  await desk.publish(label, PRICE);
  const cleared = await sendOk(await desk.client.clear(batch));
  assert.equal(cleared.result, Status.Auction);
  say("nobody bids in the auction", cleared.hash);

  const { result: open } = await desk.client.batch(batch);
  assert.ok(open);
  await waitUntil(Number(open.auction_start) + AUCTION + CLOCK_LAG);
  const settled = await sendOk(await desk.client.settle(batch));
  await sendOk(await desk.client.pay_out({ ...batch, index: order.index }));
  const paid = costOf(Side.Eur, want, PRICE, SPREAD_PPM);
  assert.equal(await holds(Side.Eur, staff.publicKey()), want);
  assert.equal(await holds(Side.Usd, payroll.address), maxPay - standbyFee(maxPay, STANDBY_PPM) - paid);
  say(`the reserve delivers all ${eur(want)} for ${usd(paid)}, 0.2% over mid`, settled.hash);
  return "an accepted order was delivered in full with nobody else around";
}

/** The oracle never publishes. Everyone gets everything back, fee included. */
async function silence() {
  const say = narrator("silence");
  const maxPay = 1_200n * TOKEN;
  const [desk, payroll, staff] = await Promise.all([
    deployPrivateDesk(PERIOD, FUNDS),
    createCustomer(Side.Eur, maxPay),
    createAccount(),
  ]);
  const label = await desk.openBatch(ORDER_TIME);
  const batch = { label: BigInt(label) };
  const order = await payroll.place(desk.id, 1_000n * TOKEN, staff.publicKey());
  say("payroll orders, then the price feed goes quiet", order.hash);

  await waitUntil(label + PERIOD + CLOCK_LAG);
  const cleared = await sendOk(await desk.client.clear(batch));
  assert.equal(cleared.result, Status.Void);
  await sendOk(await desk.client.pay_out({ ...batch, index: order.index }));
  assert.equal(await holds(Side.Usd, payroll.address), maxPay);
  assert.equal((await desk.client.reserve()).result.eur_free, FUNDS);
  say(`no price, no trade: all ${usd(maxPay)} came back, fee included`, cleared.hash);
  return "a dead price feed cost nobody anything";
}

console.log("Midfix on Stellar testnet. Three stories run side by side, about two and a half minutes.\n");
const results = await Promise.allSettled([match(), backstop(), silence()]);
console.log();
for (const result of results) {
  console.log(
    result.status === "fulfilled" ? `PASS  ${result.value}` : `FAIL  ${result.reason?.stack ?? result.reason}`,
  );
}
process.exitCode = results.every((result) => result.status === "fulfilled") ? 0 : 1;
