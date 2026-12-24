import { useCallback, useState } from "react";
import {
  APPROVAL_TIME,
  batchLabelAt,
  connect,
  type Desk,
  inTurn,
  isPaidOut,
  isWallet,
  leastMaxPay,
  otherSide,
  placeOrder,
  type Side,
  Status,
  sendOk,
} from "../../../../sdk/src/index.ts";
import { useActivity } from "../../hooks/use-activity.ts";
import { type DeskView, type LabelledBatch, useDesk } from "../../hooks/use-desk.ts";
import { useNow } from "../../hooks/use-now.ts";
import { useSession } from "../../hooks/use-session.ts";
import { useSettlement } from "../../hooks/use-settlement.ts";
import { DESKS, type DeskName } from "../../lib/desks.ts";
import { clockTime, received } from "../../lib/format.ts";
import { alignPracticePrice } from "../../lib/practice-price.ts";
import { ActivityLog } from "./activity-log.tsx";
import { BatchStage } from "./batch-stage.tsx";
import { DeskPicker } from "./desk-picker.tsx";
import { OrderForm } from "./order-form.tsx";

interface OrderRequest {
  side: Side;
  want: bigint;
  maxPay: bigint;
  to?: string;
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
  const { you, visitor, other, helper, connectWallet, refreshHoldings } = session;
  const refreshAll = useCallback(() => Promise.allSettled([refresh(), refreshHoldings()]), [refresh, refreshHoldings]);
  const activity = useActivity(refreshAll);
  const now = useNow();

  const openLabel = view ? batchLabelAt(Math.floor(now), view.terms) : 0;
  const batch = view && batchInFocus(view, you, openLabel, now);
  useSettlement(deskName, view, batch, you, helper, activity.record, refreshAll);
  const inBatch = batch !== undefined && !isPaidOut(batch) && batch.orders.some((order) => order.owner === you);

  const { id: deskId } = DESKS[deskName];

  const order = (who: "You" | "The other business", request: OrderRequest) =>
    activity.run(async (say) => {
      const { price, terms } = view ?? {};
      if (!price || !terms) throw new Error("The price feed has no recent price. Try again in a few minutes.");
      say(you ? "Preparing the order" : "Opening your test account");
      const signer = who === "You" ? await visitor() : await other();
      // Open the other business's account early, so playing it later takes one click.
      if (who === "You") other().catch(() => {});
      if (deskName === "practice") {
        say("Checking the practice price");
        const key = await helper();
        await inTurn(key, () => alignPracticePrice(price, terms.period, key));
      }
      return inTurn(signer, async () => {
        const desk = await connect<Desk>(deskId, signer);
        const owner = signer.publicKey();
        const { side, want, maxPay, to = owner } = request;
        const approves = isWallet(signer);
        const placed = await placeOrder(desk, { owner, to, side, want, maxPay }, terms, {
          approvalTime: approves ? APPROVAL_TIME : 0,
          onWait: () => say("This batch is closing. Waiting for the next"),
          onReady: () => say(approves ? "Approve it in Freighter" : "Sending the order"),
        });
        return {
          text: `${who} ordered ${received(want, side)} for the ${clockTime(placed.batch)} batch`,
          hash: placed.hash,
        };
      });
    });

  const connectFreighter = () =>
    activity.run(async (say) => {
      await connectWallet(say);
      return undefined;
    });

  const playOther = (side: Side, want: bigint) => {
    if (!view?.price) return;
    const least = leastMaxPay(side, want, view.price, view.terms);
    void order("The other business", { side, want, maxPay: least + least / 100n });
  };

  const bid = (target: LabelledBatch) =>
    activity.run(async (say) => {
      say("Delivering the gap");
      const key = await other();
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
        <OrderForm
          view={view}
          session={session}
          activity={activity}
          locked={inBatch}
          onConnect={connectFreighter}
          onPlace={(request) => order("You", request)}
        />
        <BatchStage
          desk={deskName}
          view={view}
          batch={batch}
          label={batch?.label ?? openLabel}
          you={you}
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
