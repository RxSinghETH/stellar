import { useCallback, useState } from "react";
import { explainError } from "../../../sdk/src/index.ts";

export interface Entry {
  id: number;
  text: string;
  hash: string;
}

type NewEntry = Omit<Entry, "id">;
let nextId = 1;

/** One action at a time: what is running, what went wrong, and what has happened so far. */
export function useActivity(onChange: () => Promise<unknown>) {
  const [running, setRunning] = useState<string>();
  const [error, setError] = useState<string>();
  const [entries, setEntries] = useState<Entry[]>([]);

  const record = useCallback((entry: NewEntry) => setEntries((all) => [{ ...entry, id: nextId++ }, ...all]), []);

  const run = useCallback(
    async (action: (say: (step: string) => void) => Promise<NewEntry>): Promise<boolean> => {
      setRunning("Working");
      setError(undefined);
      try {
        record(await action(setRunning));
        return true;
      } catch (reason) {
        setError(explainError(reason));
        return false;
      } finally {
        setRunning(undefined);
        await onChange();
      }
    },
    [record, onChange],
  );

  return { running, error, entries, record, run };
}

export type Activity = ReturnType<typeof useActivity>;
