import { useState } from "react";
import measured from "../../../../docs/evidence/costs.json";

type Quote = (typeof measured.quotes)[number];

/** The bars end here. Larger losses fill the bar and show their number. */
const SCALE = 1;

function Bar({ venue, loss }: { venue: string; loss: number }) {
  const width = Math.min(Math.max(loss, 0) / SCALE, 1) * 100;
  return (
    <div className="cost-bar">
      <span>{venue}</span>
      <div>
        <i className={loss > SCALE ? "beyond" : ""} style={{ width: `${width}%` }} />
      </div>
      <b>{loss.toFixed(2)}%</b>
    </div>
  );
}

function Row({ quote }: { quote: Quote }) {
  return (
    <li>
      <h3>
        {quote.amount.toLocaleString("en-US")} {quote.from}
      </h3>
      <Bar venue="Classic exchange" loss={quote.classic} />
      <Bar venue="Aquarius pools" loss={quote.aquarius} />
    </li>
  );
}

export function Costs() {
  const [from, setFrom] = useState("USDC");
  const when = new Date(measured.measuredAt).toLocaleString("en-GB", {
    timeZone: "UTC",
    dateStyle: "long",
    timeStyle: "short",
  });
  return (
    <section className="costs-section">
      <div>
        <h2>Large amounts move the market</h2>
        <p>
          What converting lost on Stellar mainnet, against the published euro price. Measured {when} UTC. Small amounts
          are cheap there. Large ones are not.
        </p>
        <h3>What Midfix charges</h3>
        <dl className="fee-card">
          <div>
            <dt>Matched with another business</dt>
            <dd>0.02%</dd>
          </div>
          <div>
            <dt>Delivered by the reserve</dt>
            <dd>0.22%</dd>
          </div>
        </dl>
        <p className="fine">Fixed terms, on testnet, for any order the reserve can cover.</p>
      </div>
      <div>
        <fieldset className="tabs">
          <legend className="visually-hidden">Direction</legend>
          {[
            ["USDC", "Buying euros"],
            ["EURC", "Selling euros"],
          ].map(([code, name]) => (
            <label key={code}>
              <input type="radio" name="direction" checked={from === code} onChange={() => setFrom(code)} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
        <ol className="cost-rows">
          {measured.quotes
            .filter((quote) => quote.from === from)
            .map((quote) => (
              <Row key={quote.amount} quote={quote} />
            ))}
        </ol>
      </div>
    </section>
  );
}
