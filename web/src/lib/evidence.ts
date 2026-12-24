// Facts the landing page shows. Each one can be opened on chain.
import type { DeskName } from "./desks.ts";

/** A real batch on the Reflector desk: 24 December 2026, 12:05 UTC. */
export const REPLAY = {
  desk: "live" as DeskName,
  label: 1_798_113_900,
  euros: 10_000,
  dollars: 6_400,
  price: 1.0685,
  gap: 4_010,
  paid: "10,686.99",
};

/** A batch only the reserve could serve, on the same desk. */
export const RESERVE_BATCH = { desk: "live" as DeskName, label: 1_798_115_400 };
/** The demo's batch whose price never came. */
export const NO_PRICE_TX = "83558d40650de4d6ded301133842d833cb56e52dc840f589dc186f25a64df63d";
/** A practice batch whose price was set 3% away on purpose. */
export const JUMP_BATCH = { desk: "practice" as DeskName, label: 1_798_123_230 };
