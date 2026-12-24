// Finds the transactions behind a batch in the desk's events. The network keeps events for about a week.
import { nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { server, unixTime } from "./network.ts";

export type StepName = "placed" | "cleared" | "filled" | "voided" | "paid";

export interface BatchEvent {
  step: StepName;
  hash: string;
  /** The order's place in the batch, for steps about one order. */
  index?: number;
}

/** Ledgers close about every 5 seconds. Assuming less starts the search a little too early, never too late. */
const SECONDS_PER_LEDGER = 4;
const LEDGERS_KEPT = 110_000;
const PAGE = 100;

export async function batchEvents(deskId: string, label: number, period: number): Promise<BatchEvent[]> {
  const batchTopic = nativeToScVal(BigInt(label), { type: "u64" }).toXdr("base64");
  const latest = (await server.getLatestLedger()).sequence;
  const age = Math.max(0, unixTime() - label) + 2 * period;
  const startLedger = latest - Math.min(LEDGERS_KEPT, Math.ceil(age / SECONDS_PER_LEDGER));
  const filters = [
    {
      type: "contract" as const,
      contractIds: [deskId],
      topics: [
        ["*", batchTopic],
        ["*", batchTopic, "*"],
      ],
    },
  ];

  const events: BatchEvent[] = [];
  let page = await server.getEvents({ startLedger, filters, limit: PAGE });
  for (;;) {
    for (const event of page.events) {
      const step = scValToNative(event.topic[0]) as StepName;
      const data = scValToNative(event.value) as { index?: number } | null;
      events.push({ step, hash: event.txHash, index: data?.index });
    }
    const reached = Number(BigInt(page.cursor.split("-")[0]) >> 32n);
    if (reached >= latest) return events;
    page = await server.getEvents({ cursor: page.cursor, filters, limit: PAGE });
  }
}
