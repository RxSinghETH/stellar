import { useEffect, useState } from "react";
import { type BatchEvent, batchEvents } from "../../../sdk/src/index.ts";

/** The transactions behind one batch, from the network's event history. Read again whenever `progress` changes. */
export function useBatchEvents(desk: string, label: number, period: number, progress: string) {
  const [events, setEvents] = useState<BatchEvent[]>();
  const [failed, setFailed] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: progress says when there is something new to read
  useEffect(() => {
    let stopped = false;
    batchEvents(desk, label, period).then(
      (found) => {
        if (stopped) return;
        setEvents(found);
        setFailed(false);
      },
      () => !stopped && setFailed(true),
    );
    return () => {
      stopped = true;
    };
  }, [desk, label, period, progress]);
  return { events, failed };
}
