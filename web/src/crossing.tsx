import { D, Side, Status, formatAmount } from "./midfix.ts";
import type { Labelled } from "./use-desk.ts";

/** Two bars on one scale: euros wanted and dollars wanted. Where both reach, businesses trade with each other. */
export function Crossing({ batch, price }: { batch?: Labelled; price: bigint }) {
  const cleared = Boolean(batch?.price);
  const sum = (side: Side) =>
    cleared ? (side === Side.Eur ? batch!.sum_eur : batch!.sum_usd) : (batch?.orders ?? []).filter((o) => o.side === side).reduce((a, o) => a + o.want, 0n);
  const eur = sum(Side.Eur), usd = sum(Side.Usd);
  const usdInEur = price ? (usd * D) / price : 0n;
  const top = eur > usdInEur ? eur : usdInEur;
  const matched = eur < usdInEur ? eur : usdInEur;
  const width = (n: bigint) => (top ? Number((n * 10_000n) / top) / 100 : 0);
  const gap = top - matched;
  const filled = batch?.status === Status.Done;

  if (!top) {
    return (
      <div className="crossing empty">
        <p>No orders yet. The first one opens this batch.</p>
      </div>
    );
  }
  const short = eur > usdInEur ? Side.Eur : Side.Usd;
  const row = (side: Side, total: bigint, own: bigint) => (
    <div className={`bar ${side === Side.Eur ? "eur" : "usd"}`}>
      <p>{side === Side.Eur ? "Euros wanted" : "Dollars wanted"} <b>{formatAmount(total, 0)}</b></p>
      <div className="lane">
        <i className="met" style={{ width: `${width(matched)}%` }} />
        {side === short && gap > 0n && <i className={`gap ${filled ? "filled" : ""}`} style={{ width: `${width(own - matched)}%` }} />}
      </div>
    </div>
  );
  const percent = Math.round(width(matched));
  return (
    <div className="crossing">
      {row(Side.Eur, eur, eur)}
      {row(Side.Usd, usd, usdInEur)}
      <p className="legend">
        {matched > 0n ? <span><i className="swatch met" />{percent}% trades between businesses at the middle price</span> : <span>Nobody is going the other way yet</span>}
        {percent < 100 && <span><i className={`swatch gap ${filled ? "filled" : ""}`} />{100 - percent}% {filled ? "was delivered from outside" : "comes from the auction or the reserve"}</span>}
      </p>
    </div>
  );
}
