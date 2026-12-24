/** The price for a batch is not published yet. */
export const NOT_YET = 9;

/** What each contract error means for the person at the desk. The numbers match types.rs. */
const REASONS: Record<number, string> = {
  2: "That amount is outside what this desk takes. The smallest order is 100.",
  3: "That address cannot receive the money. Use another one.",
  4: "The price feed has no recent price, so the desk takes no orders. Try again in a few minutes.",
  5: "The price moved while you were ordering. Raise the most you will pay and try again.",
  6: "The reserve cannot cover an order this large right now. Try a smaller amount.",
  7: "This batch is full. The next one opens soon.",
  9: "The price for this batch is not published yet.",
  10: "Somebody else already did this step.",
  11: "The auction just ended. The reserve delivers instead.",
  12: "The auction is still running.",
  13: "The auction pays less than you asked for.",
  15: "This order is already paid.",
  16: "The receiving account cannot take this token right now.",
};

/** Turns any failure into one sentence a person can act on. */
export function explainError(error: unknown): string {
  const text = String(error instanceof Error ? error.message : error);
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1]);
  if (REASONS[code]) return REASONS[code];
  if (/balance is too low/.test(text)) return "Your account does not hold enough for this order.";
  if (/failed to fetch|networkerror|network error/i.test(text)) {
    return "Stellar testnet did not answer. Check your connection and try again.";
  }
  if (/user (rejected|declined)/i.test(text)) return "You declined it in your wallet. Nothing was sent.";
  if (/tx_too_late/.test(text)) return "The batch closed before the order arrived. No money moved. Order again.";
  if (/network refused|sending the transaction to the network failed/i.test(text))
    return "The network refused the transaction. No money moved. Try again.";
  return text.split("\n")[0].slice(0, 200);
}
