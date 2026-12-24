import { formatAmount, Side } from "../../../sdk/src/index.ts";

export const unitOf = (side: Side) => (side === Side.Eur ? "EUR" : "USD");

/** An amount somebody receives, for example "10,000.00 EUR". */
export const received = (amount: bigint, side: Side) => `${formatAmount(amount)} ${unitOf(side)}`;
/** An amount somebody pays. Rounds up, so it never looks cheaper than it is. */
export const paid = (amount: bigint, side: Side) => `${formatAmount(amount, 2, "up")} ${unitOf(side)}`;

export function clockTime(seconds: number, withSeconds = false): string {
  return new Date(seconds * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
  });
}

export function countdown(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
