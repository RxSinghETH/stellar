// The practice desk's price feed can be set by anyone. The page copies Reflector's price there when it is needed.
import type { Keypair } from "@stellar/stellar-sdk";
import {
  connect,
  type Desk,
  PPM,
  type PracticeOracle,
  reader,
  Side,
  send,
  TOKEN,
  unixTime,
} from "../../../sdk/src/index.ts";
import { DESKS } from "./desks.ts";

/** A difference this small, in parts per million, is only an older copy of the same price. */
const TOLERANCE = 1_000n;

export async function publishPracticePrice(price: bigint, label: number, key: Keypair) {
  const feed = await connect<PracticeOracle>(DESKS.practice.oracle, key);
  await send(await feed.set({ price, timestamp: BigInt(label) }));
}

function isClose(a: bigint, b: bigint): boolean {
  const difference = a > b ? a - b : b - a;
  return difference * PPM <= b * TOLERANCE;
}

/** Makes sure the practice desk has a fresh price, and that nobody has left a wrong one there. */
export async function alignPracticePrice(price: bigint, period: bigint, key: Keypair) {
  const desk = await reader<Desk>(DESKS.practice.id);
  const { result } = await desk.quote({ side: Side.Eur, want: 100n * TOKEN });
  if (result.isOk() && isClose(result.unwrap().price, price)) return;
  const newestLabel = Math.floor(unixTime() / Number(period)) * Number(period);
  await publishPracticePrice(price, newestLabel, key);
}
