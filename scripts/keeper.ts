// Keeps the public testnet desk moving: clears, settles and pays out every batch. Anyone can run it.
//   npm run keeper                 only turns the handle
//   npm run keeper -- --fill 800   also fills auctions once they pay 800 parts per million (0.08%)
//   npm run keeper -- --once       does what is due now and stops
import { parseArgs } from "node:util";
import {
  Side, Status, auctionPays, formatAmount, newAccount, now, open, send, sleep, type Desk,
} from "../web/src/midfix.ts";
import { explain } from "../web/src/errors.ts";
import { deployment, give, txLink } from "./fast-desk.ts";

const { values } = parseArgs({ options: { fill: { type: "string" }, once: { type: "boolean" } } });
const fillAt = values.fill === undefined ? undefined : BigInt(values.fill);
const key = await newAccount();
const me = key.publicKey();
const desk = await open<Desk>(deployment.desk, key);
const config = (await desk.config()).result;
const say = (label: bigint, text: string, hash?: string) =>
  console.log(`${new Date().toISOString().slice(11, 19)}  batch ${label}  ${text}${hash ? "  " + txLink(hash) : ""}`);

/** Moves one batch as far as it can go now. Returns true if something may still be left to do. */
async function push(label: bigint): Promise<boolean> {
  const batch = (await desk.batch({ label })).result;
  if (!batch) return false;
  if (batch.status === Status.Open) {
    if (now() < Number(label) + 20) return true;
    const tx = await desk.clear({ label });
    if (tx.result.isErr()) return true; // the price is not out yet
    const { result, hash } = await send(tx);
    say(label, `cleared, status ${result.unwrap()}`, hash);
    return true;
  }
  if (batch.status === Status.Auction) {
    const { spread } = auctionPays(batch, config, now());
    if (now() >= Number(batch.auction_start + config.auction_secs) + 5) {
      const { result, hash } = await send(await desk.settle({ label }));
      result.unwrap();
      say(label, "the reserve delivered the remainder", hash);
    } else if (fillAt !== undefined && spread >= fillAt) {
      await give(batch.short, me, batch.remainder, key);
      const { result, hash } = await send(await desk.fill({ filler: me, label, min_receive: 0n }));
      say(label, `filled ${formatAmount(batch.remainder)} ${batch.short === Side.Eur ? "EUR" : "USD"} for ${formatAmount(result.unwrap())}`, hash);
    }
    return true;
  }
  // A payout the token refuses throws. The batch then stays on the list and is tried again.
  for (const [index, order] of batch.orders.entries()) {
    if (order.want_sent && order.refund_sent) continue;
    const { result, hash } = await send(await desk.pay_out({ label, index }));
    result.unwrap();
    say(label, `paid order ${index}`, hash);
  }
  return false;
}

console.log(`keeper ${me} on desk ${deployment.desk}`);
const finished = new Set<bigint>();
for (;;) {
  const labels = await desk.recent().then((t) => t.result).catch((e) => (console.log(explain(e)), []));
  for (const label of labels) {
    if (finished.has(label)) continue;
    // Somebody else may have done the step first. That is fine, the next round sees it.
    const more = await push(label).catch((e) => (say(label, explain(e)), true));
    if (!more) finished.add(label);
  }
  if (values.once) break;
  await sleep(4000);
}
