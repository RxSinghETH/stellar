import { type Config, costOf, otherSide, Status, TOKEN } from "../../../../sdk/src/index.ts";
import type { LabelledBatch } from "../../hooks/use-desk.ts";
import { useOutcomes } from "../../hooks/use-outcomes.ts";
import type { DeskName } from "../../lib/desks.ts";
import { paid, received } from "../../lib/format.ts";

interface Props {
  desk: DeskName;
  batch: LabelledBatch;
  index: number;
  terms: Config;
}

/** What the visitor's own order asked for, or what became of it. */
export function OrderResult({ desk, batch, index, terms }: Props) {
  const outcome = useOutcomes(desk, batch)?.[index];
  const order = batch.orders[index];
  const paying = otherSide(order.side);
  const back = order.refund_sent ? "came back" : "is coming back";

  if (!outcome) {
    return (
      <p>
        You asked for <b>{received(order.want, order.side)}</b> and pay at most <b>{received(order.max_pay, paying)}</b>
        . The reserve has set the full amount aside.
      </p>
    );
  }
  if (batch.status === Status.Void) {
    return (
      <p>
        No usable price came, so nothing was traded. All <b>{received(order.max_pay, paying)}</b> {back}, fee included.
      </p>
    );
  }
  if (!outcome.eligible) {
    return (
      <p>
        The price passed your limit, so nothing was traded. <b>{received(outcome.refund, paying)}</b> {back}.
      </p>
    );
  }
  const withoutMatch = costOf(order.side, order.want, batch.price, BigInt(terms.spread_ppm));
  const saved = withoutMatch - outcome.pays;
  return (
    <p>
      <b>{received(order.want, order.side)}</b> {order.want_sent ? "arrived" : "is on its way"} for{" "}
      <b>{paid(outcome.pays, paying)}</b>, plus a {paid(outcome.fee, paying)} fee.
      {saved > TOKEN / 100n && ` That is ${received(saved, paying)} less than without a match.`}{" "}
      {received(outcome.refund, paying)} {back}.
    </p>
  );
}
