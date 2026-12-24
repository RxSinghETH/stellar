// The page's own maths and number handling. Run with: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { explain } from "../web/src/errors.ts";
import { D, ONE, Side, auctionPays, cost, formatAmount, isAddress, parseAmount, type Batch, type Config } from "../web/src/midfix.ts";

test("prices the remainder exactly like the reference model", () => {
  const lines = readFileSync(new URL("../contracts/midfix/src/vectors.txt", import.meta.url), "utf8").trim().split("\n");
  let checked = 0;
  for (const line of lines.filter((l) => l.startsWith("B "))) {
    const [, , price, elapsed, short, remainder, expected] = line.split(" ");
    const batch = { short: short === "EUR" ? Side.Eur : Side.Usd, remainder: BigInt(remainder), price: BigInt(price), auction_start: 0n } as Batch;
    const { pays } = auctionPays(batch, { spread_ppm: 2000, auction_secs: 60n } as Config, Number(elapsed));
    assert.equal(pays, BigInt(expected));
    checked++;
  }
  assert.equal(checked, 400);
});

test("costs round up", () => {
  assert.equal(cost(Side.Eur, 1n, (108n * D) / 100n), 2n);
  assert.equal(cost(Side.Usd, 108n * ONE, (108n * D) / 100n), 100n * ONE);
});

test("reads amounts people type", () => {
  assert.equal(parseAmount("10,000"), 10_000n * ONE);
  assert.equal(parseAmount(" 1,234,567.89 "), 12_345_678_900_000n);
  assert.equal(parseAmount("0.0000001"), 1n);
  assert.equal(parseAmount(".5"), 5_000_000n);
  assert.equal(parseAmount("5."), 5n * ONE);
  for (const bad of ["", ".", "0", "-1", "1,00", "1.00000001", "10 000", "1e5", "abc", "1.2.3"]) assert.equal(parseAmount(bad), undefined, bad);
});

test("shows amounts without hiding money", () => {
  assert.equal(formatAmount(12_345_678_912_345n), "1,234,567.89");
  assert.equal(formatAmount(1n, 2, true), "0.01");
  assert.equal(formatAmount(1n), "0.00");
  assert.equal(formatAmount(999n * ONE, 0), "999");
  assert.equal(formatAmount(-15n * ONE), "-15.00");
});

test("knows an address from a typo", () => {
  assert.ok(isAddress("GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"));
  assert.ok(isAddress("CBF3B5ULBSPIW3I74XEWFABGOTGJQYB24HNNOIOS75TPGMAUPHGVNFZH"));
  for (const bad of ["", "hello", "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVM"]) assert.ok(!isAddress(bad), bad);
});

test("explains contract errors", () => {
  assert.match(explain(new Error('Transaction simulation failed: "HostError: Error(Contract, #7)"')), /batch is full/);
  assert.match(explain(new TypeError("Failed to fetch")), /did not answer/);
});
