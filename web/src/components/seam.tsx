import type { CSSProperties } from "react";

export interface SeamProps {
  /** What each side wants, ready to read. */
  euros: string;
  dollars: string;
  /** The size of each side's order book on one scale, from 0 to 1. */
  euroSize: number;
  dollarSize: number;
  /** Undefined when the batch never got a usable price. */
  price: string | undefined;
  /** Apart while orders come in. Together once they trade at the price. */
  met: boolean;
  /** The part nobody on the other side wanted has been delivered from outside. */
  filled: boolean;
  large?: boolean;
}

/** The product in one picture: euros from the left, dollars from the right, meeting at the price in the middle. */
export function Seam({ euros, dollars, euroSize, dollarSize, price, met, filled, large }: SeamProps) {
  const matched = Math.min(euroSize, dollarSize);
  const percent = (size: number) => ({ width: `${size * 100}%` }) as CSSProperties;
  const lane = (size: number) => (
    <div className="lane">
      <i className="matched" style={percent(matched)} />
      <i className="gap" style={percent(size - matched)} />
    </div>
  );
  return (
    <div className={`seam ${met ? "met" : ""} ${filled ? "filled" : ""} ${large ? "large" : ""}`}>
      <div className="half eur">
        <p>
          <span>Euros wanted</span> <b>{euros}</b>
        </p>
        {lane(euroSize)}
      </div>
      <div className="half usd">
        <p>
          <span>Dollars wanted</span> <b>{dollars}</b>
        </p>
        {lane(dollarSize)}
      </div>
      <p className="pin">
        <b>{price ?? "No price"}</b>
        <span>{price ? "dollars per euro" : "everyone refunded"}</span>
      </p>
    </div>
  );
}
