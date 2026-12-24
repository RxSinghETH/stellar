import { formatAmount, parseAmount } from "./amounts.ts";
import { ceilDiv, costOf, leastMaxPay, standbyFee } from "./pricing.ts";
import { type Config, otherSide, Side } from "./types.ts";

export interface OrderDraft {
  side: Side;
  want: string;
  /** Leave this undefined to keep the suggestion in sync with the price. */
  maxPay: string | undefined;
  to: string;
}

export interface DraftContext {
  price: bigint | undefined;
  terms: Config;
  cover: Record<Side, bigint>;
  holdings: Record<Side, bigint> | undefined;
  isAddress: (text: string) => boolean;
}

export interface CheckedOrder {
  want: bigint | undefined;
  maxPay: bigint | undefined;
  maxPayText: string;
  ifMatched: bigint | undefined;
  ifReserve: bigint | undefined;
  fee: bigint | undefined;
  problem: string | undefined;
  ready: boolean;
}

function unit(side: Side): string {
  return side === Side.Eur ? "EUR" : "USD";
}

/** Leave half a percent of room for a price change before submission. */
function suggestedMaxPay(minimum: bigint): string {
  return formatAmount(ceilDiv(minimum * 1_005n, 1_000n), 2, "up");
}

/** Keep the amount submitted to the desk equal to the amount shown to the customer. */
export function checkOrder(draft: OrderDraft, context: DraftContext): CheckedOrder {
  const { side, to } = draft;
  const { terms, cover, holdings, isAddress } = context;
  const price = context.price !== undefined && context.price > 0n ? context.price : undefined;
  const paying = otherSide(side);
  const balance = holdings?.[paying];
  const want = parseAmount(draft.want);

  let minimum: bigint | undefined;
  let ifMatched: bigint | undefined;
  let ifReserve: bigint | undefined;

  if (want !== undefined && price !== undefined) {
    minimum = leastMaxPay(side, want, price, terms);
    ifMatched = costOf(side, want, price);
    ifReserve = costOf(side, want, price, BigInt(terms.spread_ppm));
  }

  const maxPayText = draft.maxPay ?? (minimum === undefined ? "" : suggestedMaxPay(minimum));
  const maxPay = parseAmount(maxPayText);
  const fee = maxPay === undefined ? undefined : standbyFee(maxPay, terms.standby_ppm);

  let problem: string | undefined;

  if (draft.want !== "" && want === undefined) {
    problem = "Enter an amount, for example 10,000.";
  } else if (want !== undefined && want < terms.min_want) {
    problem = `The smallest order is ${formatAmount(terms.min_want)} ${unit(side)}.`;
  } else if (want !== undefined && want > cover[side]) {
    problem = "The reserve cannot cover an order this large.";
  } else if (draft.maxPay !== undefined && maxPay === undefined) {
    problem = "Enter the most you will pay as an amount.";
  } else if (maxPay !== undefined && minimum !== undefined && maxPay < minimum) {
    problem = `At today's price this needs at least ${formatAmount(minimum, 2, "up")} ${unit(paying)}.`;
  } else if (maxPay !== undefined && balance !== undefined && maxPay > balance) {
    problem = `Your account holds ${formatAmount(balance)} ${unit(paying)}.`;
  } else if (to !== "" && !isAddress(to)) {
    problem = "That is not a Stellar address.";
  }

  const ready = want !== undefined && maxPay !== undefined && price !== undefined && problem === undefined;

  return { want, maxPay, maxPayText, ifMatched, ifReserve, fee, problem, ready };
}
