import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { auctionOffer, costOf, leastMaxPay, PRICE_SCALE, standbyFee, TOKEN } from "./pricing.ts";
import { Side } from "./types.ts";

const PRICE = (108n * PRICE_SCALE) / 100n;
const TERMS = { spread_ppm: 2_000, standby_ppm: 200, auction_secs: 60n };

test("prices every gap exactly like the reference model", () => {
  const vectors = readFileSync(new URL("../../contracts/midfix/src/vectors.txt", import.meta.url), "utf8");
  const batches = vectors.split("\n").filter((line) => line.startsWith("B "));
  assert.equal(batches.length, 400);
  for (const line of batches) {
    const [, , price, elapsed, short, remainder, cost] = line.split(" ");
    const batch = {
      short: short === "EUR" ? Side.Eur : Side.Usd,
      remainder: BigInt(remainder),
      price: BigInt(price),
      auction_start: 0n,
    };
    assert.equal(auctionOffer(batch, TERMS, Number(elapsed)).pays, BigInt(cost));
  }
});

test("rounds every cost up", () => {
  assert.equal(costOf(Side.Eur, 1n, PRICE), 2n);
  assert.equal(costOf(Side.Usd, 108n * TOKEN, PRICE), 100n * TOKEN);
});

test("the least max pay covers the reserve's price after the fee, and one unit less does not", () => {
  for (const side of [Side.Eur, Side.Usd]) {
    const want = 123_456_789_123n;
    const least = leastMaxPay(side, want, PRICE, TERMS);
    const needed = costOf(side, want, PRICE, 2_000n) + 2n;
    assert.ok(least - standbyFee(least, 200) >= needed);
    assert.ok(least - 1n - standbyFee(least - 1n, 200) < needed);
  }
});

test("the auction rises in a straight line and then stays at the reserve's spread", () => {
  const batch = { short: Side.Eur, remainder: 100n * TOKEN, price: PRICE, auction_start: 1_000n };
  const spreadAt = (time: number) => auctionOffer(batch, TERMS, time).spreadPpm;
  assert.deepEqual([999, 1_000, 1_030, 1_060, 2_000].map(spreadAt), [0n, 0n, 1_000n, 2_000n, 2_000n]);
});
