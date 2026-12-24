import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAmount, formatPrice, parseAmount } from "./amounts.ts";
import { TOKEN } from "./pricing.ts";

test("reads amounts people type", () => {
  assert.equal(parseAmount("10,000"), 10_000n * TOKEN);
  assert.equal(parseAmount(" 1,234,567.89 "), 12_345_678_900_000n);
  assert.equal(parseAmount("0.0000001"), 1n);
  assert.equal(parseAmount(".5"), 5_000_000n);
  assert.equal(parseAmount("5."), 5n * TOKEN);
});

test("refuses anything that is not a clear positive amount", () => {
  for (const text of ["", ".", "0", "-1", "1,00", "1.00000001", "10 000", "1e5", "abc", "1.2.3"]) {
    assert.equal(parseAmount(text), undefined, text);
  }
});

test("rounds down what people get and up what they pay", () => {
  assert.equal(formatAmount(12_345_678_912_345n), "1,234,567.89");
  assert.equal(formatAmount(1n), "0.00");
  assert.equal(formatAmount(1n, 2, "up"), "0.01");
  assert.equal(formatAmount(999n * TOKEN, 0), "999");
  assert.equal(formatAmount(-15n * TOKEN), "-15.00");
});

test("shows a price with four decimals", () => {
  assert.equal(formatPrice(106_850_000_000_000n), "1.0685");
});
