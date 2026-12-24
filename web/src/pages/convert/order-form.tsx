import { type FormEvent, useState } from "react";
import { checkOrder, isAddress, type OrderDraft, otherSide, Side } from "../../../../sdk/src/index.ts";
import type { Activity } from "../../hooks/use-activity.ts";
import type { DeskView } from "../../hooks/use-desk.ts";
import type { Session } from "../../hooks/use-session.ts";
import { paid, received, unitOf } from "../../lib/format.ts";
import { AmountField } from "./amount-field.tsx";

interface Props {
  view: DeskView | undefined;
  session: Session;
  activity: Activity;
  onPlace: (order: { side: Side; want: bigint; maxPay: bigint; to?: string }) => Promise<boolean>;
}

const EMPTY: OrderDraft = { side: Side.Eur, want: "10,000", maxPay: undefined, to: "" };

export function OrderForm({ view, session, activity, onPlace }: Props) {
  const [draft, setDraft] = useState(EMPTY);
  // A new amount or side makes the old limit meaningless, so the suggestion returns.
  const change = (part: Partial<OrderDraft>) => setDraft((old) => ({ ...old, maxPay: undefined, ...part }));

  if (!view) return <div className="order skeleton" />;

  const { side } = draft;
  const paying = otherSide(side);
  const order = checkOrder(
    { ...draft, want: draft.want.trim(), to: draft.to.trim() },
    {
      price: view.price,
      terms: view.terms,
      cover: { [Side.Eur]: view.reserve.eur_free, [Side.Usd]: view.reserve.usd_free } as Record<Side, bigint>,
      holdings: session.holdings,
      isAddress,
    },
  );
  const show = (amount: bigint | undefined) => (amount === undefined ? "–" : paid(amount, paying));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!order.ready || order.want === undefined || order.maxPay === undefined) return;
    await onPlace({ side, want: order.want, maxPay: order.maxPay, to: draft.to.trim() || undefined });
  }

  return (
    <form className="order" onSubmit={submit}>
      <fieldset className="side-picker">
        <legend>What must arrive?</legend>
        {[Side.Eur, Side.Usd].map((option) => (
          <label key={option} className={option === Side.Eur ? "eur" : "usd"}>
            <input type="radio" name="side" checked={side === option} onChange={() => change({ side: option })} />
            <span>{option === Side.Eur ? "Euros" : "Dollars"}</span>
          </label>
        ))}
      </fieldset>
      <AmountField label="Exactly" unit={unitOf(side)} value={draft.want} onChange={(want) => change({ want })} />
      <AmountField
        label="Pay at most"
        unit={unitOf(paying)}
        value={order.maxPayText}
        onChange={(maxPay) => change({ maxPay })}
      />
      <dl className="costs">
        <div>
          <dt>If fully matched</dt>
          <dd>{show(order.ifMatched)}</dd>
        </div>
        <div>
          <dt>If nobody matches</dt>
          <dd>{show(order.ifReserve)}</dd>
        </div>
        <div>
          <dt>Cover fee</dt>
          <dd>{show(order.fee)}</dd>
        </div>
      </dl>
      <details>
        <summary>Send it to another address</summary>
        <input
          aria-label="Stellar address that receives the money"
          value={draft.to}
          onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          placeholder="G… or C…"
          spellCheck={false}
          autoComplete="off"
        />
      </details>
      <button type="submit" className="button primary" disabled={!order.ready || activity.running !== undefined}>
        {activity.running ?? "Place order"}
      </button>
      <p className="problem" role="alert">
        {order.problem ?? activity.error}
      </p>
      <p className="fine">
        {session.holdings
          ? `Your test account holds ${received(session.holdings[Side.Eur], Side.Eur)} and ${received(session.holdings[Side.Usd], Side.Usd)}. You get back what you do not spend.`
          : "No wallet needed. Your first order opens a test account in this browser and fills it."}
      </p>
    </form>
  );
}
