import { useEffect, useState } from "react";
import { type Desk, type Outcome, reader, Status, sleep } from "../../../sdk/src/index.ts";
import { DESKS, type DeskName } from "../lib/desks.ts";
import type { LabelledBatch } from "./use-desk.ts";

const ATTEMPTS = 5;

async function readOutcomes(name: DeskName, label: number, count: number): Promise<Outcome[]> {
  const desk = await reader<Desk>(DESKS[name].id);
  const calls = Array.from({ length: count }, (_, index) => desk.outcome({ label: BigInt(label), index }));
  return (await Promise.all(calls)).map(({ result }) => result.unwrap());
}

/** What each order of a finished batch paid and got back. Undefined until the batch is finished and read. */
export function useOutcomes(name: DeskName, batch: LabelledBatch | undefined): Outcome[] | undefined {
  const [read, setRead] = useState<{ id: string; outcomes: Outcome[] }>();
  const settled = batch && (batch.status === Status.Done || batch.status === Status.Void);
  const label = settled ? batch.label : undefined;
  const count = batch?.orders.length ?? 0;
  const id = `${name}/${label}`;

  useEffect(() => {
    if (label === undefined) return;
    let stopped = false;
    async function load(settledLabel: number) {
      for (let attempt = 1; attempt <= ATTEMPTS && !stopped; attempt++) {
        try {
          const outcomes = await readOutcomes(name, settledLabel, count);
          if (!stopped) setRead({ id: `${name}/${settledLabel}`, outcomes });
          return;
        } catch {
          await sleep(1000 * attempt);
        }
      }
    }
    void load(label);
    return () => {
      stopped = true;
    };
  }, [name, label, count]);

  return read?.id === id ? read.outcomes : undefined;
}
