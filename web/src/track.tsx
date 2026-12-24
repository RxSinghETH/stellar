import { Status, type Config } from "./midfix.ts";
import type { Labelled } from "./use-desk.ts";

const clockText = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

/** Where the batch is in its five minutes, and how long until the next step. */
export function Track({ batch, label, config, now }: { batch?: Labelled; label: number; config: Config; now: number }) {
  const closes = label - Number(config.lead);
  const auctionEnds = batch ? Number(batch.auction_start + config.auction_secs) : 0;
  const paid = batch?.orders.every((o) => o.want_sent && o.refund_sent);
  let step: number, text: string;
  if (batch?.status === Status.Void) [step, text] = [3, paid ? "Refunded in full" : "Refunding everyone"];
  else if (batch?.status === Status.Done) [step, text] = [3, paid ? "Everything is delivered" : "Paying everyone out"];
  else if (batch?.status === Status.Auction) [step, text] = [2, auctionEnds > now ? `Auction for the gap, ${clockText(auctionEnds - now)} left` : "The reserve is delivering"];
  else if (now >= label) [step, text] = [1, "Waiting for the price to be published"];
  else if (now >= closes) [step, text] = [1, `Orders are closed. The price is made in ${clockText(label - now)}`];
  else [step, text] = [0, `Orders close in ${clockText(closes - now)}`];
  const open = Number(config.period);
  const done = step === 0 ? Math.min(1, Math.max(0, (now - (closes - open)) / open)) : 1;
  return (
    <div className="track">
      <p className="clock" aria-live="off">{text}</p>
      <ol>
        {["Orders", "Price", "Auction", "Delivery"].map((name, i) => (
          <li key={name} className={i < step || (i === 3 && step === 3 && paid) ? "past" : i === step ? "now" : ""} aria-current={i === step ? "step" : undefined}>
            <i>{i === 0 && <s style={{ transform: `scaleX(${done})` }} />}</i>{name}
          </li>
        ))}
      </ol>
    </div>
  );
}
