/** What each contract error means for the person using the desk. The numbers match types.rs. */
const REASONS: Record<number, string> = {
  2: "That amount is outside what this desk takes. The smallest order is 100.",
  3: "That address cannot receive the money. Use another one.",
  4: "The price feed has no recent price, so the desk is not taking orders. Try again in a few minutes.",
  5: "The price moved while you were ordering. Raise the most you will pay a little and try again.",
  6: "The reserve cannot cover an order this large right now. Try a smaller amount.",
  7: "This batch is full. The next one opens in a few minutes.",
  9: "The price for this batch is not published yet.",
  10: "Somebody else already did this step.",
  11: "The auction just ended. The reserve delivers instead.",
  12: "The auction is still running.",
  13: "The auction pays less than you asked for.",
  15: "This order is already paid.",
  16: "The receiving account cannot take this token right now.",
};

export function explain(error: unknown): string {
  const text = String(error instanceof Error ? error.message : error);
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  if (code && REASONS[Number(code)]) return REASONS[Number(code)];
  if (/balance is too low/.test(text)) return "Your test account does not hold enough for this order.";
  if (/Failed to fetch|NetworkError|network/i.test(text)) return "Stellar testnet did not answer. Check your connection and try again.";
  return text.split("\n")[0].slice(0, 200);
}
