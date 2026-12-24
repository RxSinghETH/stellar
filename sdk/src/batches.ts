import { PRICE_SCALE } from "./pricing.ts";
import { type Batch, type Config, Side, Status } from "./types.ts";

/** Orders move to the next batch as soon as the lead time begins. */
export function batchLabelAt(time: number, terms: Pick<Config, "period" | "lead">): number {
  const period = Number(terms.period);
  return (Math.floor((time + Number(terms.lead)) / period) + 1) * period;
}

/** How long the batch that takes orders now stays open, in seconds. */
export function secondsToClose(time: number, terms: Pick<Config, "period" | "lead">): number {
  return batchLabelAt(time, terms) - Number(terms.lead) - time;
}

export type Phase = "ordering" | "waiting" | "auction" | "delivering" | "delivered" | "refunding" | "refunded";

/** A finished batch can still owe tokens to its customers. */
export function isPaidOut(batch: Batch): boolean {
  return (
    (batch.status === Status.Done || batch.status === Status.Void) &&
    batch.orders.every((order) => order.want_sent && order.refund_sent)
  );
}

/** Show a deadline only while there is a known time to wait for. */
export function phaseOf(
  batch: Batch | undefined,
  label: number,
  terms: Config,
  time: number,
): { phase: Phase; endsAt?: number } {
  if (batch?.status === Status.Void) return { phase: isPaidOut(batch) ? "refunded" : "refunding" };

  if (batch?.status === Status.Done) {
    return { phase: isPaidOut(batch) ? "delivered" : "delivering" };
  }

  if (batch?.status === Status.Auction) {
    const endsAt = Number(batch.auction_start + terms.auction_secs);
    return time < endsAt ? { phase: "auction", endsAt } : { phase: "delivering" };
  }

  const closesAt = label - Number(terms.lead);
  if (time < closesAt) return { phase: "ordering", endsAt: closesAt };
  if (time < label) return { phase: "waiting", endsAt: label };
  return { phase: "waiting" };
}

export interface Totals {
  eur: bigint;
  usd: bigint;
  eurValue: bigint;
  usdValue: bigint;
  matched: bigint;
  gap: bigint;
  short: Side | undefined;
  matchedShare: number;
  /** Each side's size against the larger one, from 0 to 1. */
  eurShare: number;
  usdShare: number;
}

/** Use cleared sums because orders priced out of the batch no longer count. */
export function totalsOf(batch: Batch | undefined, price: bigint): Totals {
  let eur = 0n;
  let usd = 0n;
  let rate = price;

  if (batch && batch.price > 0n) {
    eur = batch.sum_eur;
    usd = batch.sum_usd;
    rate = batch.price;
  } else {
    for (const order of batch?.orders ?? []) {
      if (order.side === Side.Eur) eur += order.want;
      else usd += order.want;
    }
  }

  const eurValue = eur;
  const usdValue = rate === 0n ? 0n : (usd * PRICE_SCALE) / rate;
  const matched = eurValue < usdValue ? eurValue : usdValue;
  const larger = eurValue > usdValue ? eurValue : usdValue;
  const gap = larger - matched;
  const short = gap === 0n ? undefined : eurValue > usdValue ? Side.Eur : Side.Usd;
  const shareOf = (value: bigint) => (larger === 0n ? 0 : Number(value) / Number(larger));

  return {
    eur,
    usd,
    eurValue,
    usdValue,
    matched,
    gap,
    short,
    matchedShare: shareOf(matched),
    eurShare: shareOf(eurValue),
    usdShare: shareOf(usdValue),
  };
}

export type Step = "clear" | "settle" | "pay";

/** Skip steps whose deadline has not arrived or whose work is complete. */
export function nextStep(batch: Batch, label: number, terms: Config, time: number): Step | undefined {
  if (batch.status === Status.Open) return time >= label ? "clear" : undefined;

  if (batch.status === Status.Auction) {
    const endsAt = Number(batch.auction_start + terms.auction_secs);
    return time >= endsAt ? "settle" : undefined;
  }

  return isPaidOut(batch) ? undefined : "pay";
}

/**
 * Which order to pay next, given how many attempts were made before. Going around the unpaid ones means that an
 * account that cannot receive money never holds up the others.
 */
export function nextUnpaid(batch: Batch, attempts: number): number | undefined {
  const unpaid = batch.orders.flatMap((order, index) => (order.want_sent && order.refund_sent ? [] : [index]));
  return unpaid.length === 0 ? undefined : unpaid[attempts % unpaid.length];
}
