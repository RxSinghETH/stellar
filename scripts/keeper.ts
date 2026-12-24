// Keeps the live testnet desk moving: clears, settles and pays out every batch. Anyone can run it.
//   npm run keeper                 only does the public steps
//   npm run keeper -- --fill 800   also bids in auctions once they pay 800 parts per million (0.08%)
//   npm run keeper -- --once       does what is due now and stops
import { parseArgs } from "node:util";
import {
  auctionOffer,
  type Batch,
  connect,
  createAccount,
  type Desk,
  explainError,
  explorerLink,
  formatAmount,
  isPaidOut,
  mint,
  nextStep,
  nextUnpaid,
  Status,
  sendOk,
  sleep,
  unixTime,
} from "../sdk/src/index.ts";
import { deployment, tokenOf } from "./lib/private-desk.ts";

const ROUND = 4_000;
/** The ledger's clock runs a few seconds behind ours. */
const CLOCK_LAG = 5;

const { values: options } = parseArgs({ options: { fill: { type: "string" }, once: { type: "boolean" } } });
const bidFrom = options.fill === undefined ? undefined : BigInt(options.fill);
const key = await createAccount();
const desk = await connect<Desk>(deployment.live.desk, key);
const { result: terms } = await desk.config();

function report(label: bigint, text: string, hash?: string) {
  const time = new Date().toISOString().slice(11, 19);
  console.log(`${time}  batch ${label}  ${text}${hash ? `  ${explorerLink("tx", hash)}` : ""}`);
}

async function bid(label: bigint, batch: Batch) {
  const filler = key.publicKey();
  await mint(tokenOf(batch.short), filler, batch.remainder, key);
  const { result, hash } = await sendOk(await desk.fill({ filler, label, min_receive: 0n }));
  report(label, `delivered ${formatAmount(batch.remainder)} for ${formatAmount(result)}`, hash);
}

let attempts = 0;

/** Does the next due step of one batch. */
async function advance(label: bigint, batch: Batch) {
  const now = unixTime() - CLOCK_LAG;
  const wantsToBid =
    bidFrom !== undefined && batch.status === Status.Auction && auctionOffer(batch, terms, now).spreadPpm >= bidFrom;
  switch (nextStep(batch, Number(label), terms, now)) {
    case "clear": {
      const attempt = await desk.clear({ label });
      if (attempt.result.isErr()) return; // The price is not out yet.
      const { hash } = await sendOk(attempt);
      return report(label, "cleared", hash);
    }
    case "settle": {
      const { hash } = await sendOk(await desk.settle({ label }));
      return report(label, "the reserve delivered the gap", hash);
    }
    case "pay": {
      const index = nextUnpaid(batch, attempts++);
      if (index === undefined) return;
      const { hash } = await sendOk(await desk.pay_out({ label, index }));
      return report(label, `paid order ${index}`, hash);
    }
    default:
      if (wantsToBid) await bid(label, batch);
  }
}

console.log(`keeper ${key.publicKey()} on desk ${deployment.live.desk}`);
const finished = new Set<bigint>();

async function round() {
  const { result: labels } = await desk.recent();
  for (const label of labels.filter((label) => !finished.has(label))) {
    try {
      const { result: batch } = await desk.batch({ label });
      if (!batch || isPaidOut(batch)) finished.add(label);
      else await advance(label, batch);
    } catch (error) {
      // Somebody else may have done the step first. The next round sees it.
      report(label, explainError(error));
    }
  }
}

do {
  await round().catch((error) => console.log(explainError(error)));
  if (!options.once) await sleep(ROUND);
} while (!options.once);
