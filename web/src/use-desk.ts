import { useCallback, useEffect, useRef, useState } from "react";
import { Side, open, type Batch, type Config, type Desk, type Quote, type Reserve } from "./midfix.ts";
import { deployment } from "./wallet.ts";

export interface Labelled extends Batch { label: number }
export interface DeskState { config: Config; reserve: Reserve; quote?: Quote; batches: Labelled[] }

const reader = open<Desk>(deployment.desk);

/** Reads the desk every few seconds. `batches` holds the newest ones, newest first. */
export function useDesk() {
  const [state, setState] = useState<DeskState>();
  const [offline, setOffline] = useState(false);
  const config = useRef<Config>(undefined);
  const finished = useRef(new Map<number, Labelled>());

  const refresh = useCallback(async () => {
    try {
      const desk = await reader;
      config.current ??= (await desk.config()).result;
      const [reserve, quote, recent] = await Promise.all([
        desk.reserve(), desk.quote({ side: Side.Eur, want: config.current.min_want }), desk.recent(),
      ]);
      const batches = await Promise.all(recent.result.slice(-8).reverse().map(async (label) => {
        const known = finished.current.get(Number(label));
        if (known) return known;
        const batch = (await desk.batch({ label })).result!;
        const labelled = { ...batch, label: Number(label) };
        if (batch.status >= 2 && batch.orders.every((o) => o.want_sent && o.refund_sent)) finished.current.set(Number(label), labelled);
        return labelled;
      }));
      setState({
        config: config.current, reserve: reserve.result, batches,
        quote: quote.result.isOk() ? quote.result.unwrap() : undefined,
      });
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (document.visibilityState === "visible") await refresh();
      if (live) timer = setTimeout(loop, 4000);
    };
    void loop();
    return () => { live = false; clearTimeout(timer); };
  }, [refresh]);

  return { state, offline, refresh };
}

/** The current time in seconds, once a second. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
