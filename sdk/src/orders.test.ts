import assert from "node:assert/strict";
import { test } from "node:test";
import { type Client, type Desk, isWallet, type Wallet } from "./client.ts";
import { unixTime } from "./network.ts";
import { APPROVAL_TIME, placeOrder } from "./orders.ts";
import { Side } from "./types.ts";

const LEAD = 10;
const ORDER = { owner: "G1", to: "G1", side: Side.Eur, want: 1n, maxPay: 2n };

/** A desk whose batches close at `closings`, one for each time an order is prepared. */
function fakeDesk(closings: number[], onSign = () => {}, answer = async () => {}) {
  const log = { prepared: 0, sent: 0, expiry: 0 };
  const desk = {
    async place() {
      const label = BigInt(closings[log.prepared++] + LEAD);
      const place = { unwrap: () => [label, 3] };
      const options: { timeoutInSeconds?: number } = {};
      return {
        result: place,
        options,
        async sign() {
          log.expiry = unixTime() + (options.timeoutInSeconds ?? 0);
          onSign();
        },
        async send() {
          log.sent++;
          await answer();
          return {
            result: place,
            sendTransactionResponse: { hash: "ab", status: "PENDING" },
            getTransactionResponse: { status: "SUCCESS" },
          };
        },
      };
    },
  };
  return { desk: desk as unknown as Client<Desk>, log };
}

test("an order expires before its batch closes", async () => {
  const closes = unixTime() + 60;
  const { desk, log } = fakeDesk([closes]);
  const placed = await placeOrder(desk, ORDER, { lead: BigInt(LEAD) });
  assert.deepEqual(placed, { batch: closes + LEAD, index: 3, hash: "ab" });
  assert.equal(log.expiry, closes - 1);
});

test("an order waits for the next batch when there is no time to approve it", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000_000 });
  const now = unixTime();
  const { desk, log } = fakeDesk([now + APPROVAL_TIME, now + 120]);
  let waited = 0;
  const placing = placeOrder(
    desk,
    ORDER,
    { lead: BigInt(LEAD) },
    { approvalTime: APPROVAL_TIME, onWait: () => waited++ },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([waited, log.prepared, log.sent], [1, 1, 0]);
  t.mock.timers.tick(APPROVAL_TIME * 1000 + 5_000);
  assert.equal((await placing).batch, now + 120 + LEAD);
  assert.equal(log.sent, 1);
});

test("an order approved after its batch closed is never sent", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000 });
  const { desk, log } = fakeDesk([unixTime() + 60], () => t.mock.timers.tick(61_000));
  await assert.rejects(placeOrder(desk, ORDER, { lead: BigInt(LEAD) }), /Nothing was sent/);
  assert.equal(log.sent, 0);
});

test("a lost answer does not invite a second order", async () => {
  const lost = async () => {
    throw new TypeError("Failed to fetch");
  };
  const { desk } = fakeDesk([unixTime() + 60], undefined, lost);
  await assert.rejects(placeOrder(desk, ORDER, { lead: BigInt(LEAD) }), /before you try again/);
});

test("tells a wallet from a key", () => {
  const wallet: Wallet = { publicKey: () => "G1", signTransaction: async (xdr) => ({ signedTxXdr: xdr }) };
  assert.equal(isWallet(wallet), true);
});
