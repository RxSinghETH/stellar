import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Batch,
  type Config,
  type Desk,
  isPaidOut,
  type Reserve,
  reader,
  Side,
  TOKEN,
} from "../../../sdk/src/index.ts";
import { DESKS, type DeskName } from "../lib/desks.ts";

export interface LabelledBatch extends Batch {
  label: number;
}

export interface DeskView {
  terms: Config;
  reserve: Reserve;
  /** Reflector's newest euro price. Undefined while it is too old to use. */
  price: bigint | undefined;
  priceTime: number | undefined;
  /** The newest batches first. */
  batches: LabelledBatch[];
}

const POLL = 3_000;

async function readPrice() {
  const { result } = await (await reader<Desk>(DESKS.live.id)).quote({ side: Side.Eur, want: 100n * TOKEN });
  if (result.isErr()) return { price: undefined, priceTime: undefined };
  const { price, price_time } = result.unwrap();
  return { price, priceTime: Number(price_time) };
}

const knownTerms = new Map<DeskName, Config>();

/** A desk's terms are fixed when it is deployed, so they are read from the network only once. */
export async function readTerms(name: DeskName): Promise<Config> {
  const known = knownTerms.get(name);
  if (known) return known;
  const { result } = await (await reader<Desk>(DESKS[name].id)).config();
  knownTerms.set(name, result);
  return result;
}

/** Finished batches never change, so each is read from the network only once. */
const finished = new Map<string, LabelledBatch>();

export async function readBatch(desk: string, label: bigint): Promise<LabelledBatch | undefined> {
  const id = `${desk}/${label}`;
  const known = finished.get(id);
  if (known) return known;
  const { result: batch } = await (await reader<Desk>(desk)).batch({ label });
  if (!batch) return undefined;
  const labelled = { ...batch, label: Number(label) };
  if (isPaidOut(batch)) finished.set(id, labelled);
  return labelled;
}

export async function readDesk(name: DeskName): Promise<DeskView> {
  const { id } = DESKS[name];
  const desk = await reader<Desk>(id);
  const [terms, reserve, recent, price] = await Promise.all([
    readTerms(name),
    desk.reserve(),
    desk.recent(),
    readPrice(),
  ]);
  const batches = await Promise.all(recent.result.toReversed().map((label) => readBatch(id, label)));
  return {
    terms,
    reserve: reserve.result,
    batches: batches.filter((batch) => batch !== undefined),
    ...price,
  };
}

/** Follows a desk while the page is visible. */
export function useDesk(name: DeskName) {
  const [state, setState] = useState<{ name: DeskName; view: DeskView }>();
  const [offline, setOffline] = useState(false);
  const newestRead = useRef(0);

  const refresh = useCallback(async () => {
    const read = ++newestRead.current;
    // A slower, older answer must not replace a newer one.
    const isNewest = () => read === newestRead.current;
    try {
      const view = await readDesk(name);
      if (isNewest()) {
        setState({ name, view });
        setOffline(false);
      }
    } catch {
      if (isNewest()) setOffline(true);
    }
  }, [name]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    async function poll() {
      if (document.visibilityState === "visible") await refresh();
      if (!stopped) timer = setTimeout(poll, POLL);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  return { view: state?.name === name ? state.view : undefined, offline, refresh };
}
