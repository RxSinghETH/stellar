import { useCallback, useState } from "react";
import {
  batchLabelAt,
  type Config,
  connect,
  type Desk,
  inTurn,
  isPaidOut,
  leastMaxPay,
  otherSide,
  type Side,
  Status,
  secondsToClose,
  sendOk,
  sleep,
  unixTime,
} from "../../../../sdk/src/index.ts";
import { useActivity } from "../../hooks/use-activity.ts";
import { type DeskView, type LabelledBatch, useDesk } from "../../hooks/use-desk.ts";
import { useNow } from "../../hooks/use-now.ts";
import { type Role, useSession } from "../../hooks/use-session.ts";
import { useSettlement } from "../../hooks/use-settlement.ts";
import { DESKS, type DeskName } from "../../lib/desks.ts";
import { clockTime, received } from "../../lib/format.ts";
import { alignPracticePrice } from "../../lib/practice-price.ts";
import { ActivityLog } from "./activity-log.tsx";
import { BatchStage } from "./batch-stage.tsx";
import { DeskPicker } from "./desk-picker.tsx";
import { OrderForm } from "./order-form.tsx";

interface NewOrder {
  side: Side;
  want: bigint;
  maxPay: bigint;
  to?: string;
}

/**
 * Seconds an order needs to reach the ledger. An order prepared for one batch cannot land in the next, because a Stellar
 * transaction names the records it will touch in advance.
 */
const ORDER_TIME = 12;

async function waitForRoom(terms: Config, say: (step: string) => void) {
  const left = secondsToClose(unixTime(), terms);
  if (left >= ORDER_TIME) return;
  say("This batch is closing. Waiting for the next");
  // The ledger's clock runs a few seconds behind ours.
  await sleep((left + 6) * 1000);
}

/** How long a finished batch stays on screen, in seconds. */
const LINGER = 600;

/** The batch to show: the visitor's oldest unfinished one, else their newest for a while, else the one taking orders. */
function batchInFocus({ batches }: DeskView, you: string | undefined, openLabel: number, now: number) {
  const yours = batches.filter((batch) => batch.orders.some((order) => order.owner === you));
  const unfinished = yours.findLast((batch) => !isPaidOut(batch));
  const recent = yours.find((batch) => now < batch.label + LINGER);
  return unfinished ?? recent ?? batches.find((batch) => batch.label === openLabel);
}

export function Convert() {
  const [deskName, setDeskName] = useState<DeskName>("practice");
  const { view, offline, refresh } = useDesk(deskName);
  const session = useSession();
  const { you, account, refreshHoldings } = session;
  const refreshAll = useCallback(() => Promise.allSettled([refresh(), refreshHoldings()]), [refresh, refreshHoldings]);
  const activity = useActivity(refreshAll);
  const now = useNow();

  const openLabel = view ? batchLabelAt(Math.floor(now), view.terms) : 0;
  const batch = view && batchInFocus(view, you?.publicKey(), openLabel, now);
  useSettlement(deskName, view, batch, you, activity.record, refreshAll);

  const { id: deskId } = DESKS[deskName];

  const placeOrder = (role: Role, order: NewOrder) =>
    activity.run(async (say) => {
      const { price, terms } = view ?? {};
      if (!price || !terms) throw new Error("The price feed has no recent price. Try again in a few minutes.");
      say(role === "you" && !you ? "Opening your test account" : "Sending the order");
      const key = await account(role);
      // Open the other business's account early, so playing it later takes one click.
      if (role === "you") account("other").catch(() => {});
      return inTurn(key, async () => {
        const desk = await connect<Desk>(deskId, key);
        if (deskName === "practice") {
          say("Checking the practice price");
          await alignPracticePrice(desk, price, terms.period, key);
        }
        await waitForRoom(terms, say);
        say("Sending the order");
        const { side, want, maxPay, to = key.publicKey() } = order;
        const { result, hash } = await sendOk(
          await desk.place({ owner: key.publicKey(), to, side, want, max_pay: maxPay }),
        );
        const who = role === "you" ? "You" : "The other business";
        return { text: `${who} ordered ${received(want, side)} for the ${clockTime(Number(result[0]))} batch`, hash };
      });
    });

  const playOther = (side: Side, want: bigint) => {
    if (!view?.price) return;
    const least = leastMaxPay(side, want, view.price, view.terms);
    void placeOrder("other", { side, want, maxPay: least + least / 100n });
  };

  const bid = (target: LabelledBatch) =>
    activity.run(async (say) => {
      say("Delivering the gap");
      const key = await account("other");
      return inTurn(key, async () => {
        const desk = await connect<Desk>(deskId, key);
        const { result, hash } = await sendOk(
          await desk.fill({ filler: key.publicKey(), label: BigInt(target.label), min_receive: 0n }),
        );
        const delivered = received(target.remainder, target.short);
        return { text: `A bidder delivered ${delivered} for ${received(result, otherSide(target.short))}`, hash };
      });
    });

  return (
    <div className="page convert">
      <div className="page-head">
        <h1>Convert</h1>
        <DeskPicker value={deskName} onChange={setDeskName} disabled={batch?.status === Status.Auction} />
      </div>
      {offline && (
        <p className="notice" role="status">
          Stellar testnet is not answering. Trying again every few seconds.
        </p>
      )}
      <div className="workbench">
        <OrderForm view={view} session={session} activity={activity} onPlace={(order) => placeOrder("you", order)} />
        <BatchStage
          desk={deskName}
          view={view}
          batch={batch}
          label={batch?.label ?? openLabel}
          you={you?.publicKey()}
          now={now}
          busy={activity.running !== undefined}
          onPlayOther={playOther}
          onBid={bid}
        />
      </div>
      <ActivityLog entries={activity.entries} />
    </div>
  );
}
