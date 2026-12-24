// The contract's pricing, for showing numbers before they are on chain. It mirrors contracts/midfix/src/math.rs.
import { type Batch, type Config, Side } from "./types.ts";

/** An oracle price is US dollars per euro, times this. */
export const PRICE_SCALE = 10n ** 14n;
/** Fees and spreads are in parts per million. */
export const PPM = 1_000_000n;
/** One whole token, in token units. */
export const TOKEN = 10_000_000n;
/** Room for rounding when a side shares its cost. */
const ROUNDING_ROOM = 2n;

export const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** What `amount` of one side's token costs in the other token, at `price` plus a spread. */
export function costOf(side: Side, amount: bigint, price: bigint, spreadPpm = 0n): bigint {
  return side === Side.Eur
    ? ceilDiv(amount * price * (PPM + spreadPpm), PRICE_SCALE * PPM)
    : ceilDiv(amount * PRICE_SCALE * (PPM + spreadPpm), price * PPM);
}

export const standbyFee = (maxPay: bigint, standbyPpm: number): bigint => ceilDiv(maxPay * BigInt(standbyPpm), PPM);

/** The smallest `max_pay` the desk accepts for `want` at `price`. */
export function leastMaxPay(
  side: Side,
  want: bigint,
  price: bigint,
  terms: Pick<Config, "spread_ppm" | "standby_ppm">,
): bigint {
  const budget = costOf(side, want, price, BigInt(terms.spread_ppm)) + ROUNDING_ROOM;
  return ceilDiv(budget * PPM, PPM - BigInt(terms.standby_ppm));
}

/** What the auction pays for the whole gap at `time`, and at which spread. */
export function auctionOffer(
  batch: Pick<Batch, "short" | "remainder" | "price" | "auction_start">,
  terms: Pick<Config, "spread_ppm" | "auction_secs">,
  time: number,
): { spreadPpm: bigint; pays: bigint } {
  const elapsed = BigInt(Math.max(0, Math.floor(time) - Number(batch.auction_start)));
  const full = BigInt(terms.spread_ppm);
  const spreadPpm = elapsed >= terms.auction_secs ? full : (full * elapsed) / terms.auction_secs;
  return { spreadPpm, pays: costOf(batch.short, batch.remainder, batch.price, spreadPpm) };
}
