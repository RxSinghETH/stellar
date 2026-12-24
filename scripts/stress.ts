// Fills one batch with the most orders it can take and settles it, to prove a full batch fits Stellar's real limits.
// node scripts/stress.ts
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { ONE, Side, Status, newAccount, open, send, server, type Desk } from "../web/src/midfix.ts";
import { AUCTION, PRICE, fastDesk, give, txLink, until } from "./fast-desk.ts";

const PERIOD = 150, OWNERS = 8, EACH = 4, WANT = 100n * ONE, MAX = 120n * ONE;
const desk = await fastDesk(PERIOD, 50_000n * ONE);
const owners = await Promise.all(Array.from({ length: OWNERS }, () => newAccount()));
await Promise.all(owners.map(async (k) => {
  await give(Side.Eur, k.publicKey(), MAX * BigInt(EACH), k);
  await give(Side.Usd, k.publicKey(), MAX * BigInt(EACH), k);
}));
const label = await desk.openBatch(100);
let retries = 0;
await Promise.all(owners.map(async (k: Keypair, o) => {
  const client = await open<Desk>(desk.id, k);
  for (let i = 0; i < EACH; i++) {
    const side = (o + i) % 3 === 0 ? Side.Usd : Side.Eur;
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await send(await client.place({ owner: k.publicKey(), to: k.publicKey(), side, want: WANT, max_pay: MAX }));
        assert.equal(Number(r.result.unwrap()[0]), label);
        break;
      } catch (e) {
        if (attempt === 5) throw e;
        retries++;
      }
    }
  }
}));
const count = (await desk.desk.batch({ label: BigInt(label) })).result!.orders.length;
console.log(`${count} orders in one batch, ${retries} retries because the batch grew while an order was on its way`);
assert.equal(count, OWNERS * EACH);

async function report(name: string, hash: string) {
  const tx = await server.getTransaction(hash);
  assert.equal(tx.status, "SUCCESS");
  const r = (tx as any).envelopeXdr;
  const v1 = r.v1 ? (typeof r.v1 === "function" ? r.v1() : r.v1) : r;
  const get = (x: any, k: string) => (typeof x[k] === "function" ? x[k]() : x[k]);
  const res = get(get(get(v1, "tx").ext ? { e: get(get(v1, "tx"), "ext") } : {}, "e"), "value") ?? get(get(get(v1, "tx"), "ext"), "sorobanData");
  const resources = get(res, "resources");
  console.log(`${name}: ${get(resources, "instructions")} instructions, ${get(resources, "writeBytes")} bytes written  ${txLink(hash)}`);
}
await until(label);
await desk.publish(label, PRICE);
const cleared = await send(await desk.desk.clear({ label: BigInt(label) }));
assert.equal(cleared.result.unwrap(), Status.Auction);
await report("clear", cleared.hash).catch((e) => console.log("clear", txLink(cleared.hash), String(e).slice(0, 80)));
await until(Number((await desk.desk.batch({ label: BigInt(label) })).result!.auction_start) + AUCTION + 6);
const settled = await send(await desk.desk.settle({ label: BigInt(label) }));
settled.result.unwrap();
await report("settle", settled.hash).catch((e) => console.log("settle", txLink(settled.hash), String(e).slice(0, 80)));
const paid = await send(await desk.desk.pay_out({ label: BigInt(label), index: 31 }));
paid.result.unwrap();
await report("pay_out", paid.hash).catch((e) => console.log("pay_out", txLink(paid.hash), String(e).slice(0, 80)));
console.log("PASS  a full batch settles within the network's limits");
