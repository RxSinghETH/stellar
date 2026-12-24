import { ExternalLink } from "../../components/external-link.tsx";
import { REPOSITORY } from "../../lib/desks.ts";

export function Verify() {
  return (
    <section className="verify">
      <div>
        <h2>Check it yourself</h2>
        <p>One command plays three stories on testnet and checks every balance to the last unit. No wallet, no keys.</p>
        <pre>
          <code>
            git clone {REPOSITORY}
            {"\n"}cd stellar && npm ci && npm run demo
          </code>
        </pre>
      </div>
      <ul>
        <li>
          <ExternalLink href={`${REPOSITORY}/blob/main/contracts/midfix/src/test.rs`}>Contract tests</ExternalLink> run
          6,000 random sequences and check after every step that the desk holds exactly what it owes.
        </li>
        <li>
          <ExternalLink href={`${REPOSITORY}/blob/main/tools/reference.py`}>A second implementation</ExternalLink> of
          the pricing agrees on 400 batches.
        </li>
        <li>
          <ExternalLink href={`${REPOSITORY}/blob/main/tools/plant_bugs.py`}>Fourteen planted bugs</ExternalLink> are
          all caught by the tests.
        </li>
      </ul>
    </section>
  );
}
