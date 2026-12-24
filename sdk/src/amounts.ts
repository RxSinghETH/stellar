// Token amounts are whole numbers of 0.0000001. People type and read decimals.
import { ceilDiv, PRICE_SCALE, TOKEN } from "./pricing.ts";

const DECIMALS = 7;
const TYPED = /^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,7}))?$/;

/** Reads "10,000" or "0.5". Returns undefined for anything that is not a positive amount with at most 7 decimals. */
export function parseAmount(text: string): bigint | undefined {
  const match = TYPED.exec(text.trim());
  if (!match || (!match[1] && !match[2])) return undefined;
  const whole = BigInt((match[1] ?? "0").replaceAll(",", ""));
  const fraction = BigInt((match[2] ?? "").padEnd(DECIMALS, "0"));
  const units = whole * TOKEN + fraction;
  return units > 0n ? units : undefined;
}

/** Shows an amount with `digits` decimals. Rounds down, or up when it is something a person must pay. */
export function formatAmount(units: bigint, digits = 2, round: "down" | "up" = "down"): string {
  const step = 10n ** BigInt(DECIMALS - digits);
  const size = units < 0n ? -units : units;
  const steps = round === "up" ? ceilDiv(size, step) : size / step;
  const perWhole = 10n ** BigInt(digits);
  const whole = (steps / perWhole).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  const fraction = digits > 0 ? `.${(steps % perWhole).toString().padStart(digits, "0")}` : "";
  return `${units < 0n && steps > 0n ? "-" : ""}${whole}${fraction}`;
}

/** Shows an oracle price, for example 1.0685. */
export const formatPrice = (price: bigint, digits = 4): string => (Number(price) / Number(PRICE_SCALE)).toFixed(digits);
