// Fills one batch with the most orders it can take and settles it, to prove a full batch fits Stellar's real limits.
//   node scripts/stress.ts
import assert from "node:assert/strict";
import { createAccount, explorerLink, mint, Side, Status, sendOk, TOKEN } from "../sdk/src/index.ts";
import { AUCTION, deployPrivateDesk, PRICE, placeOrder, tokenOf, waitUntil } from "./lib/private-desk.ts";

const PERIOD = 150;
const OWNERS = 8;
const ORDERS_EACH = 4;
const WANT = 100n * TOKEN;
const MAX_PAY = 120n * TOKEN;

const desk = await deployPrivateDesk(PERIOD, 50_000n * TOKEN);
const owners = await Promise.all(Array.from({ length: OWNERS }, createAccount));
await Promise.all(
  owners.map(async (key) => {
    for (const side of [Side.Eur, Side.Usd]) {
      await mint(tokenOf(side), key.publicKey(), MAX_PAY * BigInt(ORDERS_EACH), key);
    }
  }),
);

const label = await desk.openBatch(100);
await Promise.all(
  owners.map(async (key, owner) => {
    for (let i = 0; i < ORDERS_EACH; i++) {
      const side = (owner + i) % 3 === 0 ? Side.Usd : Side.Eur;
      const order = await placeOrder(desk.id, key, { side, want: WANT, maxPay: MAX_PAY, to: key.publicKey() });
      assert.equal(order.batch, label);
    }
  }),
);
const batch = { label: BigInt(label) };
const { result: full } = await desk.client.batch(batch);
assert.equal(full?.orders.length, OWNERS * ORDERS_EACH);
console.log(`${full.orders.length} orders from ${OWNERS} accounts at once, none refused`);

await waitUntil(label);
await desk.publish(label, PRICE);
const cleared = await sendOk(await desk.client.clear(batch));
assert.equal(cleared.result, Status.Auction);
console.log(`cleared   ${explorerLink("tx", cleared.hash)}`);

const { result: open } = await desk.client.batch(batch);
assert.ok(open);
await waitUntil(Number(open.auction_start) + AUCTION + 6);
const settled = await sendOk(await desk.client.settle(batch));
console.log(`settled   ${explorerLink("tx", settled.hash)}`);
const paid = await sendOk(await desk.client.pay_out({ ...batch, index: OWNERS * ORDERS_EACH - 1 }));
console.log(`paid out  ${explorerLink("tx", paid.hash)}`);
console.log("PASS  a full batch settles within the network's limits");
