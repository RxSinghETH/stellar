import { useEffect, useState } from "react";

export type ReplayStep = "gather" | "price" | "meet" | "fill" | "done";

const SCRIPT: [ReplayStep, number][] = [
  ["gather", 2_600],
  ["price", 2_200],
  ["meet", 2_400],
  ["fill", 2_200],
  ["done", 5_000],
];

const prefersStillness = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Plays a finished batch step by step, again and again. Shows only the result to people who prefer less motion. */
export function useReplay(): ReplayStep {
  const [position, setPosition] = useState(() => (prefersStillness() ? SCRIPT.length - 1 : 0));
  useEffect(() => {
    if (prefersStillness()) return;
    const timer = setTimeout(() => setPosition((position + 1) % SCRIPT.length), SCRIPT[position][1]);
    return () => clearTimeout(timer);
  }, [position]);
  return SCRIPT[position][0];
}
