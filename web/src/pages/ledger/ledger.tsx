import { formatAmount, formatPrice, Status, totalsOf } from "../../../../sdk/src/index.ts";
import { type LabelledBatch, useDesk } from "../../hooks/use-desk.ts";
import { DESKS, type DeskName, RESERVE } from "../../lib/desks.ts";
import { clockTime, unitOf } from "../../lib/format.ts";
import { links } from "../../lib/router.ts";

const STATUS_NAMES = {
  [Status.Open]: "Taking orders",
  [Status.Auction]: "In auction",
  [Status.Done]: "Settled",
  [Status.Void]: "Refunded",
};

function gapFiller(batch: LabelledBatch): string {
  if (batch.price === 0n) return "–";
  if (batch.remainder === 0n) return "No gap";
  const amount = `${formatAmount(batch.remainder, 0)} ${unitOf(batch.short)}`;
  if (!batch.filler) return `${amount}, open`;
  return `${amount}, ${batch.filler === RESERVE ? "reserve" : "bidder"}`;
}

function Row({ desk, batch }: { desk: DeskName; batch: LabelledBatch }) {
  const totals = totalsOf(batch, batch.price || batch.ref_price);
  const day = new Date(batch.label * 1000).toLocaleDateString([], { day: "numeric", month: "short" });
  return (
    <tr>
      <td>
        <a href={links.ticket(desk, batch.label)}>
          {day}, {clockTime(batch.label, desk === "practice")}
        </a>
      </td>
      <td>{batch.price ? formatPrice(batch.price) : "none"}</td>
      <td>{formatAmount(totals.eur, 0)}</td>
      <td>{formatAmount(totals.usd, 0)}</td>
      <td>{Math.round(totals.matchedShare * 100)}%</td>
      <td>{gapFiller(batch)}</td>
      <td>{STATUS_NAMES[batch.status]}</td>
    </tr>
  );
}

function DeskLedger({ name }: { name: DeskName }) {
  const { view, offline } = useDesk(name);
  const { title, about } = DESKS[name];
  return (
    <section className="desk-ledger">
      <h2>{title}</h2>
      <p>{about}</p>
      {!view && (
        <div className="skeleton rows">{offline && <p>Stellar testnet is not answering. Trying again.</p>}</div>
      )}
      {view?.batches.length === 0 && (
        <p>
          No batches yet. <a href={links.convert}>Place the first order</a>.
        </p>
      )}
      {view && view.batches.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Batch</th>
                <th>Price</th>
                <th>Euros wanted</th>
                <th>Dollars wanted</th>
                <th>Matched</th>
                <th>Gap</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {view.batches.map((batch) => (
                <Row key={batch.label} desk={name} batch={batch} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Ledger() {
  return (
    <div className="page">
      <div className="page-head">
        <h1>Ledger</h1>
        <p>Every batch, read from the contracts as you open this page. Each one links to its transactions.</p>
      </div>
      <DeskLedger name="live" />
      <DeskLedger name="practice" />
    </div>
  );
}
