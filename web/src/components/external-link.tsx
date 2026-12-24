import type { ReactNode } from "react";

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="external" href={href} target="_blank" rel="noreferrer">
      {children}
      <svg viewBox="0 0 12 12" width="0.7em" height="0.7em" aria-hidden="true">
        <path d="M3 1.5h7.5V9M10.2 1.8 1.5 10.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    </a>
  );
}
