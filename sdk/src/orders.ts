import type { Client, Desk } from "./client.ts";
import { sleep, unixTime } from "./network.ts";
import { sendOk } from "./transactions.ts";
import type { Config, Side } from "./types.ts";

export interface NewOrder {
  owner: string;
  to: string;
  side: Side;
  want: bigint;
  maxPay: bigint;
}

export interface PlacedOrder {
  /** The batch the order joined, and its place in it. */
  batch: number;
  index: number;
  hash: string;
}

interface PlaceOptions {
  /** Extra seconds the signer needs. */
  approvalTime?: number;
  /** Called when this batch closes too soon and the order waits for the next. */
  onWait?: () => void;
  /** Called when the order is ready to sign. */
  onReady?: () => void;
}

/** Seconds an order may need to reach the ledger. */
const TRAVEL_TIME = 12;
/** Seconds a person may need to read and approve an order in a wallet. */
export const APPROVAL_TIME = 25;
/** Ledgers close about every 5 seconds, and their clock is that much behind ours. */
const LEDGER = 5;

/**
 * Places an order in a batch that stays open long enough. A Stellar transaction names the records it will touch in
 * advance, so an order prepared for one batch is refused if it arrives in the next. Our clock and the ledger's differ,
 * so the contract's own answer decides which batch that is, and the order expires when that batch closes.
 */
export async function placeOrder(
  desk: Client<Desk>,
  order: NewOrder,
  terms: Pick<Config, "lead">,
  { approvalTime = 0, onWait = () => {}, onReady = () => {} }: PlaceOptions = {},
): Promise<PlacedOrder> {
  const { owner, to, side, want, maxPay } = order;
  for (;;) {
    const prepared = await desk.place({ owner, to, side, want, max_pay: maxPay });
    const [label] = prepared.result.unwrap();
    const closes = Number(label - terms.lead);
    const secondsLeft = closes - unixTime();
    if (secondsLeft >= TRAVEL_TIME + approvalTime) {
      onReady();
      const { result, hash } = await sendOk(prepared, closes - 1);
      return { batch: Number(result[0]), index: Number(result[1]), hash };
    }
    onWait();
    await sleep(Math.max(secondsLeft + LEDGER, 1) * 1000);
  }
}
