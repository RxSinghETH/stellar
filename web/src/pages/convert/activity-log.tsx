import { explorerLink } from "../../../../sdk/src/index.ts";
import { ExternalLink } from "../../components/external-link.tsx";
import type { Entry } from "../../hooks/use-activity.ts";

export function ActivityLog({ entries }: { entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="activity">
      <h2>On chain so far</h2>
      <ol>
        {entries.map(({ id, text, hash }) => (
          <li key={id}>
            <span>{text}</span>
            <ExternalLink href={explorerLink("tx", hash)}>Transaction</ExternalLink>
          </li>
        ))}
      </ol>
    </section>
  );
}
