import {
  type Config,
  costOf,
  formatAmount,
  type Order,
  otherSide,
  type Side,
  TOKEN,
} from "../../../../sdk/src/index.ts";
import { unitOf } from "../../lib/format.ts";

interface Props {
  order: Order;
  price: bigint;
  terms: Config;
  busy: boolean;
  onPlay: (side: Side, want: bigint) => void;
}

/** About 60% of the order, in round numbers, so there is both a match and a gap to look at. */
function oppositeAmount(order: Order, price: bigint, minimum: bigint): bigint {
  const value = costOf(order.side, (order.want * 6n) / 10n, price);
  const step = value > 1_000n * TOKEN ? 100n * TOKEN : 10n * TOKEN;
  const round = (value / step) * step;
  return round > minimum ? round : minimum;
}

export function PlayOther({ order, price, terms, busy, onPlay }: Props) {
  const side = otherSide(order.side);
  const want = oppositeAmount(order, price, terms.min_want);
  return (
    <div className="invite">
      <p>Nobody is on the other side yet. Play that business too, and watch the orders meet.</p>
      <button type="button" className="button" disabled={busy} onClick={() => onPlay(side, want)}>
        Order {formatAmount(want, 0)} {unitOf(side)} as the other business
      </button>
    </div>
  );
}
