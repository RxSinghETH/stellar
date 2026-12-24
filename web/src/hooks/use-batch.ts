import { useEffect, useState } from "react";
import { type Config, isPaidOut } from "../../../sdk/src/index.ts";
import { DESKS, type DeskName } from "../lib/desks.ts";
import { type LabelledBatch, readBatch, readTerms } from "./use-desk.ts";

const POLL = 3_000;

export interface BatchView {
  terms: Config;
  /** Undefined when the desk has no batch with this label. */
  batch: LabelledBatch | undefined;
}

/** Follows one batch until it is paid out. Works for any batch, however old. */
export function useBatch(name: DeskName, label: number) {
  const [view, setView] = useState<BatchView>();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let finished = false;
      try {
        const [terms, batch] = await Promise.all([readTerms(name), readBatch(DESKS[name].id, BigInt(label))]);
        if (stopped) return;
        setView({ terms, batch });
        setOffline(false);
        finished = batch !== undefined && isPaidOut(batch);
      } catch {
        if (!stopped) setOffline(true);
      }
      if (!stopped && !finished) timer = setTimeout(poll, POLL);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [name, label]);

  return { view, offline };
}
