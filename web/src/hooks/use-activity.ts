import { useCallback, useRef, useState } from "react";
import { explainError } from "../../../sdk/src/index.ts";

/** Something that happened on the network. Its transaction identifies it. */
export interface Entry {
  text: string;
  hash: string;
}

/** One action at a time: what is running, what went wrong, and what has happened on the network so far. */
export function useActivity(onChange: () => Promise<unknown>) {
  const [running, setRunning] = useState<string>();
  const [error, setError] = useState<string>();
  const [entries, setEntries] = useState<Entry[]>([]);

  const busy = useRef(false);

  const record = useCallback((entry: Entry) => setEntries((all) => [entry, ...all]), []);

  const run = useCallback(
    async (action: (say: (step: string) => void) => Promise<Entry | undefined>): Promise<boolean> => {
      // A second click can come before the button shows that it is off.
      if (busy.current) return false;
      busy.current = true;
      setRunning("Working");
      setError(undefined);
      try {
        const entry = await action(setRunning);
        if (entry) record(entry);
        return true;
      } catch (reason) {
        setError(explainError(reason));
        return false;
      } finally {
        busy.current = false;
        setRunning(undefined);
        await onChange();
      }
    },
    [record, onChange],
  );

  return { running, error, entries, record, run };
}

export type Activity = ReturnType<typeof useActivity>;
