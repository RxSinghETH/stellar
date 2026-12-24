import {
  explorerLink,
  formatAmount,
  formatPrice,
  type Order,
  type Outcome,
  otherSide,
  Status,
  totalsOf,
} from "../../../../sdk/src/index.ts";
import { ExternalLink } from "../../components/external-link.tsx";
import { Seam } from "../../components/seam.tsx";
import { useBatch } from "../../hooks/use-batch.ts";
import { useBatchEvents } from "../../hooks/use-batch-events.ts";
import type { LabelledBatch } from "../../hooks/use-desk.ts";
import { useOutcomes } from "../../hooks/use-outcomes.ts";
import { DESKS, type DeskName, RESERVE } from "../../lib/desks.ts";
import { clockTime, paid, received, shortAddress } from "../../lib/format.ts";
import { links } from "../../lib/router.ts";

function verdict(batch: LabelledBatch): string {
  switch (batch.status) {
    case Status.Open:
      return "Taking orders.";
    case Status.Auction:
      return `Matched at ${formatPrice(batch.price)}. The gap is up for auction.`;
    case Status.Void:
      return "No usable price came in time, or it moved more than 2%. Everyone is refunded in full.";
    case Status.Done: {
      if (batch.remainder === 0n) return `Settled at ${formatPrice(batch.price)}. Nothing from outside was needed.`;
      const who = batch.filler === RESERVE ? "The reserve" : "A bidder";
      const spread = (batch.spread_ppm / 10_000).toFixed(3);
      return `Settled at ${formatPrice(batch.price)}. ${who} delivered ${received(batch.remainder, batch.short)}, ${spread}% over the middle price.`;
    }
  }
}

function OrderRow({ order, outcome }: { order: Order; outcome: Outcome | undefined }) {
  const paying = otherSide(order.side);
  return (
    <tr>
      <td>
        <ExternalLink href={explorerLink("account", order.owner)}>{shortAddress(order.owner)}</ExternalLink>
      </td>
      <td>{received(order.want, order.side)}</td>
      <td>{received(order.max_pay, paying)}</td>
      <td>{outcome ? (outcome.eligible ? paid(outcome.pays, paying) : "nothing") : "–"}</td>
      <td>{outcome ? received(outcome.refund, paying) : "–"}</td>
    </tr>
  );
}

function Transactions({ desk, batch, period }: { desk: DeskName; batch: LabelledBatch; period: number }) {
  const payouts = batch.orders.filter((order) => order.want_sent && order.refund_sent).length;
  const progress = `${batch.status}/${batch.orders.length}/${payouts}`;
  const { events, failed } = useBatchEvents(DESKS[desk].id, batch.label, period, progress);
  const names = {
    placed: "Order placed",
    cleared: "Price read, orders matched",
    filled: "Gap delivered",
    voided: "Batch refunded",
    paid: "Paid out",
  };
  if (failed) return <p>The network did not return this batch's history. It keeps about a week.</p>;
  if (!events) return <div className="skeleton rows" />;
  if (events.length === 0) return <p>The network no longer keeps this batch's history.</p>;
  return (
    <ol className="transactions">
      {events.map((event) => (
        <li key={`${event.hash}/${event.step}`}>
          {names[event.step]}
          {event.index !== undefined && `, order ${event.index + 1}`}
          <ExternalLink href={explorerLink("tx", event.hash)}>{event.hash.slice(0, 8)}</ExternalLink>
        </li>
      ))}
    </ol>
  );
}

export function TicketPage({ desk, label }: { desk: DeskName; label: number }) {
  const { view, offline } = useBatch(desk, label);
  const batch = view?.batch;
  const outcomes = useOutcomes(desk, batch);

  if (!view) {
    return (
      <div className="page skeleton tall">{offline && <p>Stellar testnet is not answering. Trying again.</p>}</div>
    );
  }
  if (!batch) {
    return (
      <div className="page">
        <h1>No such batch</h1>
        <p>
          This desk has no batch at that time. <a href={links.ledger}>Back to the ledger</a>
        </p>
      </div>
    );
  }

  const price = batch.price || batch.ref_price;
  const totals = totalsOf(batch, price);
  const day = new Date(label * 1000).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="page ticket">
      <p>
        <a href={links.ledger}>Ledger</a>
      </p>
      <h1>
        {day}, {clockTime(label, desk === "practice")}
      </h1>
      <p className="verdict">{verdict(batch)}</p>
      <Seam
        euros={formatAmount(totals.eur, 0)}
        dollars={formatAmount(totals.usd, 0)}
        euroSize={totals.eurShare}
        dollarSize={totals.usdShare}
        price={batch.status === Status.Void ? undefined : formatPrice(price)}
        met={batch.price > 0n}
        filled={batch.status === Status.Done}
      />
      <h2>Orders</h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Business</th>
              <th>Wanted exactly</th>
              <th>Would pay at most</th>
              <th>Paid</th>
              <th>Got back</th>
            </tr>
          </thead>
          <tbody>
            {batch.orders.map((order, index) => (
              // Orders never move or disappear, so their place in the batch identifies them.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              <OrderRow key={index} order={order} outcome={outcomes?.[index]} />
            ))}
          </tbody>
        </table>
      </div>
      <h2>Transactions</h2>
      <Transactions desk={desk} batch={batch} period={Number(view.terms.period)} />
      <p>
        <ExternalLink href={explorerLink("contract", DESKS[desk].id)}>The desk's contract</ExternalLink>
      </p>
    </div>
  );
}
