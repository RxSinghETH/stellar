import { REPOSITORY } from "../lib/desks.ts";
import { links, type Route } from "../lib/router.ts";
import { ExternalLink } from "./external-link.tsx";

export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11 2v20A10 10 0 0 1 11 2Z" fill="var(--mark-eur, var(--eur))" />
      <path d="M13 2v20A10 10 0 0 0 13 2Z" fill="var(--mark-usd, var(--usd-strong))" />
    </svg>
  );
}

export function Header({ page }: { page: Route["page"] }) {
  const current = (match: boolean) => (match ? "page" : undefined);
  return (
    <header className={`header ${page === "home" ? "over-hero" : ""}`}>
      <a className="brand" href={links.home}>
        <Mark />
        Midfix
      </a>
      <nav>
        <a href={links.convert} aria-current={current(page === "convert")}>
          Convert
        </a>
        <a href={links.ledger} aria-current={current(page === "ledger" || page === "ticket")}>
          Ledger
        </a>
        <span className="wide-only">
          <ExternalLink href={REPOSITORY}>Code</ExternalLink>
        </span>
      </nav>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <p>Runs on Stellar testnet with test tokens. Not audited.</p>
      <p>
        <ExternalLink href={REPOSITORY}>Code</ExternalLink>
        <ExternalLink href={`${REPOSITORY}/blob/main/docs/SPEC.md`}>The exact rules</ExternalLink>
        <ExternalLink href={`${REPOSITORY}#limits`}>Known limits</ExternalLink>
      </p>
    </footer>
  );
}
