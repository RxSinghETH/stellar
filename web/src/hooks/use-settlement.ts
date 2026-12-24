import type { Keypair } from "@stellar/stellar-sdk";
import { useEffect, useRef } from "react";
import {
  type Config,
  connect,
  contractError,
  type Desk,
  inTurn,
  NOT_YET,
  nextStep,
  nextUnpaid,
  Status,
  sendOk,
  unixTime,
} from "../../../sdk/src/index.ts";
import { DESKS, type DeskName } from "../lib/desks.ts";
import { received } from "../lib/format.ts";
import { publishPracticePrice } from "../lib/practice-price.ts";
import type { Activity } from "./use-activity.ts";
import type { DeskView, LabelledBatch } from "./use-desk.ts";

/** The ledger's clock runs a few seconds behind ours. */
const CLOCK_LAG = 5;
const RETRY_AFTER = 3_500;

interface Turn {
  name: DeskName;
  batch: LabelledBatch;
  terms: Config;
  price: bigint | undefined;
  you: string;
  key: Keypair;
  /** How many steps were tried before this one. */
  attempts: number;
}

async function clearBatch({ name, batch, price, key }: Turn) {
  const label = BigInt(batch.label);
  const desk = await connect<Desk>(DESKS[name].id, key);
  let attempt = await desk.clear({ label });
  if (contractError(attempt) === NOT_YET && name === "practice" && price) {
    await publishPracticePrice(price, batch.label, key);
    attempt = await desk.clear({ label });
  }
  if (contractError(attempt) === NOT_YET) return undefined;
  const { result, hash } = await sendOk(attempt);
  const text =
    result === Status.Void ? "No usable price came. Everyone is refunded" : "The price came in and the batch cleared";
  return { text, hash };
}

async function takeStep(turn: Turn) {
  const { name, batch, terms, you, key, attempts } = turn;
  const label = BigInt(batch.label);
  switch (nextStep(batch, batch.label, terms, unixTime() - CLOCK_LAG)) {
    case "clear":
      return clearBatch(turn);
    case "settle": {
      const desk = await connect<Desk>(DESKS[name].id, key);
      const { hash } = await sendOk(await desk.settle({ label }));
      return { text: `Nobody bid. The reserve delivered ${received(batch.remainder, batch.short)}`, hash };
    }
    case "pay": {
      const index = nextUnpaid(batch, attempts);
      if (index === undefined) return undefined;
      const desk = await connect<Desk>(DESKS[name].id, key);
      const { hash } = await sendOk(await desk.pay_out({ label, index }));
      const isYours = batch.orders[index].owner === you;
      return { text: isYours ? "You were paid out" : "The other business was paid out", hash };
    }
    default:
      return undefined;
  }
}

/** Takes the public steps of the visitor's batch as they fall due, so it finishes without any server of ours. */
export function useSettlement(
  name: DeskName,
  view: DeskView | undefined,
  batch: LabelledBatch | undefined,
  you: string | undefined,
  helper: () => Promise<Keypair>,
  record: Activity["record"],
  refresh: () => Promise<unknown>,
) {
  const busy = useRef(false);
  const lastTry = useRef(0);
  const attempts = useRef(0);

  // Each poll brings a new view, which is when a step can fall due.
  useEffect(() => {
    if (!view || !batch || !you || busy.current || Date.now() - lastTry.current < RETRY_AFTER) return;
    if (!batch.orders.some((order) => order.owner === you)) return;
    busy.current = true;
    lastTry.current = Date.now();
    const turn = { name, batch, terms: view.terms, price: view.price, you, attempts: attempts.current++ };
    helper()
      .then((key) => inTurn(key, () => takeStep({ ...turn, key })))
      .then(async (entry) => {
        if (!entry) return;
        record(entry);
        await refresh();
      })
      // Somebody else may take a step first. The next poll shows it, so there is nothing to report here.
      .catch((reason) => console.info("step not taken:", reason))
      .finally(() => {
        busy.current = false;
      });
  }, [name, view, batch, you, helper, record, refresh]);
}
