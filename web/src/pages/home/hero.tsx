import { Seam } from "../../components/seam.tsx";
import { REPLAY } from "../../lib/evidence.ts";
import { links } from "../../lib/router.ts";
import { type ReplayStep, useReplay } from "./use-replay.ts";

const number = (value: number) => value.toLocaleString("en-US");

const CAPTIONS: Record<ReplayStep, string> = {
  gather: "Orders come in from both sides.",
  price: `Orders close. Then the price is made: ${REPLAY.price}.`,
  meet: "Equal parts trade with each other at that price.",
  fill: `A bidder delivers the last ${number(REPLAY.gap)} euros.`,
  done: `${number(REPLAY.euros)} euros arrived for ${REPLAY.paid} dollars.`,
};

export function Hero() {
  const step = useReplay();
  const reached = (target: ReplayStep) => Object.keys(CAPTIONS).indexOf(step) >= Object.keys(CAPTIONS).indexOf(target);
  const dollarShare = REPLAY.dollars / REPLAY.price / REPLAY.euros;
  return (
    <section className="hero">
      <h1>
        <span>Meet in</span> <span>the middle.</span>
      </h1>
      <div className="hero-copy">
        <p>You need euros to arrive, exactly. Someone else needs dollars.</p>
        <p>Every five minutes Midfix trades you with each other at one published price. A reserve covers the rest.</p>
        <a className="button light" href={links.convert}>
          Run a test batch
        </a>
        <a className="button dark" href={links.ledger}>
          Open the ledger
        </a>
      </div>
      <Seam
        large
        euros={number(REPLAY.euros)}
        dollars={number(REPLAY.dollars)}
        euroSize={1}
        dollarSize={dollarShare}
        price={reached("price") ? REPLAY.price.toFixed(4) : "?"}
        met={reached("meet")}
        filled={reached("fill")}
      />
      <p className="replay-caption">
        <span>{CAPTIONS[step]}</span>
        <a href={links.ticket(REPLAY.desk, REPLAY.label)}>A real batch from 24 December</a>
      </p>
    </section>
  );
}
