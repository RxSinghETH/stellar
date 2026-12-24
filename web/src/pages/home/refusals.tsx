import type { ReactNode } from "react";
import { explorerLink } from "../../../../sdk/src/index.ts";
import { ExternalLink } from "../../components/external-link.tsx";
import { REPOSITORY } from "../../lib/desks.ts";
import { JUMP_BATCH, NO_PRICE_TX, RESERVE_BATCH } from "../../lib/evidence.ts";
import { links } from "../../lib/router.ts";

interface Case {
  problem: string;
  answer: string;
  proof: ReactNode;
}

const CASES: Case[] = [
  {
    problem: "The price never comes",
    answer: "Everyone gets everything back, fee included.",
    proof: <ExternalLink href={explorerLink("tx", NO_PRICE_TX)}>Refunded on testnet</ExternalLink>,
  },
  {
    problem: "The price jumps more than 2%",
    answer: "The batch refuses to trade and refunds everyone.",
    proof: <a href={links.ticket(JUMP_BATCH.desk, JUMP_BATCH.label)}>See the refused batch</a>,
  },
  {
    problem: "Nobody is on the other side",
    answer: "The reserve delivers. It set your full amount aside when you ordered.",
    proof: <a href={links.ticket(RESERVE_BATCH.desk, RESERVE_BATCH.label)}>See the batch it covered</a>,
  },
  {
    problem: "One recipient is blocked",
    answer: "Everyone else is still paid, and the payer can redirect the money.",
    proof: (
      <ExternalLink href={`${REPOSITORY}/blob/main/contracts/midfix/src/test.rs`}>
        Tested as a_blocked_recipient_stops_nobody_else
      </ExternalLink>
    ),
  },
];

export function Refusals() {
  return (
    <section>
      <h2>When something goes wrong</h2>
      <ul className="refusals">
        {CASES.map(({ problem, answer, proof }) => (
          <li key={problem}>
            <h3>{problem}</h3>
            <p>{answer}</p>
            <p>{proof}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
