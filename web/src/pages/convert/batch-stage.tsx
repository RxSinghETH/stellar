import {
  auctionOffer,
  formatAmount,
  formatPrice,
  otherSide,
  type Phase,
  phaseOf,
  type Side,
  Status,
  totalsOf,
} from "../../../../sdk/src/index.ts";
import { Seam } from "../../components/seam.tsx";
import type { DeskView, LabelledBatch } from "../../hooks/use-desk.ts";
import type { DeskName } from "../../lib/desks.ts";
import { clockTime, countdown, received } from "../../lib/format.ts";
import { links } from "../../lib/router.ts";
import { OrderResult } from "./order-result.tsx";
import { PlayOther } from "./play-other.tsx";

interface Props {
  desk: DeskName;
  view: DeskView | undefined;
  batch: LabelledBatch | undefined;
  label: number;
  you: string | undefined;
  now: number;
  busy: boolean;
  onPlayOther: (side: Side, want: bigint) => void;
  onBid: (batch: LabelledBatch) => void;
}

const PHASE_ORDER: Phase[][] = [
  ["ordering"],
  ["waiting"],
  ["auction"],
  ["delivering", "delivered", "refunding", "refunded"],
];
const STEP_NAMES = ["Orders", "Price", "Auction", "Delivery"];
/** A bid sent later than this could reach the ledger after the auction ends. */
const LAST_CALL = 7;

function headline(phase: Phase, left: number | undefined): string {
  const time = left === undefined ? "" : countdown(left);
  switch (phase) {
    case "ordering":
      return `Orders close in ${time}`;
    case "waiting":
      return left === undefined ? "Waiting for the price" : `Closed. Price in ${time}`;
    case "auction":
      return `Auction for the gap, ${time}`;
    case "delivering":
      return "Delivering";
    case "delivered":
      return "Delivered";
    case "refunding":
      return "Refunding everyone";
    case "refunded":
      return "Refunded in full";
  }
}

export function BatchStage({ desk, view, batch, label, you, now, busy, onPlayOther, onBid }: Props) {
  if (!view) return <section className="stage skeleton" aria-label="Loading the desk" />;

  const { terms } = view;
  const price = batch?.price || view.price || 0n;
  const { phase, endsAt } = phaseOf(batch, label, terms, now);
  const totals = totalsOf(batch, price);
  const yourIndex = batch?.orders.findIndex((order) => order.owner === you) ?? -1;
  const yours = batch?.orders[yourIndex];
  const auctionLeft = phase === "auction" && endsAt ? endsAt - now : 0;
  const nobodyOpposite = yours && !batch?.orders.some((order) => order.side !== yours.side);

  return (
    <section className="stage" aria-label="The batch">
      <div className="stage-head">
        <p className="stage-clock">{headline(phase, endsAt === undefined ? undefined : endsAt - now)}</p>
        <p>
          {yours ? "Your batch" : "Next batch"}, priced at {clockTime(label, desk === "practice")}
        </p>
      </div>
      <Seam
        euros={formatAmount(totals.eur, 0)}
        dollars={formatAmount(totals.usd, 0)}
        euroSize={totals.eurShare}
        dollarSize={totals.usdShare}
        price={batch?.status === Status.Void ? undefined : formatPrice(price)}
        met={batch !== undefined && batch.price > 0n}
        filled={batch?.status === Status.Done}
      />
      <ol className="steps">
        {STEP_NAMES.map((name, index) => {
          const active = PHASE_ORDER.findIndex((phases) => phases.includes(phase));
          const state =
            index < active || phase === "delivered" || phase === "refunded" ? "past" : index === active ? "active" : "";
          return (
            <li key={name} className={state} aria-current={index === active ? "step" : undefined}>
              {name}
            </li>
          );
        })}
      </ol>
      <div className="stage-body">
        {!batch && <p>No orders yet. The first one opens this batch.</p>}
        {batch && yours && <OrderResult desk={desk} batch={batch} index={yourIndex} terms={terms} />}
        {yours && nobodyOpposite && phase === "ordering" && price > 0n && (
          <PlayOther order={yours} price={price} terms={terms} busy={busy} onPlay={onPlayOther} />
        )}
        {batch && phase === "auction" && (
          <div className="invite">
            <p>
              Deliver the missing {received(batch.remainder, batch.short)} and take{" "}
              <b>{received(auctionOffer(batch, terms, now).pays, otherSide(batch.short))}</b>. The offer rises until the
              reserve steps in.
            </p>
            <button
              type="button"
              className="button"
              disabled={busy || auctionLeft < LAST_CALL}
              onClick={() => onBid(batch)}
            >
              Bid as another business
            </button>
          </div>
        )}
        {batch && batch.price > 0n && (
          <p>
            <a href={links.ticket(desk, label)}>See this batch in the ledger</a>
          </p>
        )}
      </div>
    </section>
  );
}
