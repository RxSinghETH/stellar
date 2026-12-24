// Four pages behind the URL's hash, so the site works from any static host without server rules.
import { useSyncExternalStore } from "react";
import { type DeskName, isDeskName } from "./desks.ts";

export type Route = { page: "home" } | { page: "convert" } | { page: "ledger" } | Ticket;
export interface Ticket {
  page: "ticket";
  desk: DeskName;
  label: number;
}

export const links = {
  home: "#/",
  convert: "#/convert",
  ledger: "#/ledger",
  ticket: (desk: DeskName, label: number) => `#/ledger/${desk}/${label}`,
};

export function parseRoute(hash: string): Route {
  const [page, desk, label] = hash.replace(/^#\/?/, "").split("/");
  if (page === "convert") return { page };
  if (page === "ledger" && desk && isDeskName(desk) && /^\d+$/.test(label ?? "")) {
    return { page: "ticket", desk, label: Number(label) };
  }
  return page === "ledger" ? { page } : { page: "home" };
}

function subscribe(onChange: () => void) {
  const change = () => {
    window.scrollTo(0, 0);
    onChange();
  };
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
}

export const useRoute = (): Route => parseRoute(useSyncExternalStore(subscribe, () => window.location.hash));
