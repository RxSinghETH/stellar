import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAmount } from "./amounts.ts";
import { checkOrder, type DraftContext, type OrderDraft } from "./order-draft.ts";
import { leastMaxPay, PRICE_SCALE, standbyFee, TOKEN } from "./pricing.ts";
import { type Config, Side } from "./types.ts";

const terms: Config = {
  eur: "EUR",
  usd: "USD",
  oracle: "oracle",
  feed: "feed",
  reserve: "reserve",
  spread_ppm: 10_000,
  standby_ppm: 1_000,
  period: 100n,
  lead: 10n,
  grace: 20n,
  auction_secs: 30n,
  max_move_ppm: 10_000,
  max_orders: 100,
  min_want: 100n * TOKEN,
};

const price = 2n * PRICE_SCALE;

function amounts(eur: bigint, usd: bigint): Record<Side, bigint> {
  return { [Side.Eur]: eur * TOKEN, [Side.Usd]: usd * TOKEN };
}

function draft(changes: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: Side.Eur,
    want: "100",
    maxPay: undefined,
    to: "",
    ...changes,
  };
}

function context(changes: Partial<DraftContext> = {}): DraftContext {
  return {
    price,
    terms,
    cover: amounts(10_000n, 10_000n),
    holdings: amounts(20_000n, 20_000n),
    isAddress: (text) => text === "valid-address",
    ...changes,
  };
}

function check(changes: Partial<OrderDraft> = {}, overrides: Partial<DraftContext> = {}) {
  return checkOrder(draft(changes), context(overrides));
}

test("An empty draft waits for input without showing an error.", () => {
  assert.deepEqual(check({ want: "" }), {
    want: undefined,
    maxPay: undefined,
    maxPayText: "",
    ifMatched: undefined,
    ifReserve: undefined,
    fee: undefined,
    problem: undefined,
    ready: false,
  });
});

test("The suggestion adds half a percent and rounds up to a cent.", () => {
  const result = check({}, { price: PRICE_SCALE, terms: { ...terms, spread_ppm: 0, standby_ppm: 0 } });

  assert.equal(result.maxPayText, "100.51");
  assert.equal(result.maxPay, 100n * TOKEN + 5_100_000n);
  assert.equal(result.ready, true);
});

test("The suggestion preserves a fractional token unit before rounding up.", () => {
  const result = check(
    { want: "100.0995023" },
    { price: PRICE_SCALE, terms: { ...terms, spread_ppm: 0, standby_ppm: 0 } },
  );

  assert.equal(result.maxPayText, "100.61");
});

test("The suggested payment is also the amount used for the standby fee.", () => {
  const result = check();

  assert.equal(result.maxPayText, "203.22");
  assert.equal(result.fee, standbyFee(203n * TOKEN + 2_200_000n, terms.standby_ppm));
});

test("A euro order shows its matched and reserve costs in dollars.", () => {
  const result = check();

  assert.equal(result.ifMatched, 200n * TOKEN);
  assert.equal(result.ifReserve, 202n * TOKEN);
});

test("A dollar order shows its matched and reserve costs in euros.", () => {
  const result = check({ side: Side.Usd });

  assert.equal(result.ifMatched, 50n * TOKEN);
  assert.equal(result.ifReserve, 50n * TOKEN + 5_000_000n);
});

test("A typed payment keeps its original formatting.", () => {
  const result = check({ maxPay: "1,000.0000001" });

  assert.equal(result.maxPayText, "1,000.0000001");
  assert.equal(result.maxPay, 1_000n * TOKEN + 1n);
  assert.equal(result.ready, true);
});

test("A typed payment determines the fee even before a price arrives.", () => {
  const result = check({ maxPay: "250" }, { price: undefined });

  assert.equal(result.fee, 2_500_000n);
  assert.equal(result.ready, false);
});

test("A missing price leaves the suggestion and cost estimates unknown.", () => {
  const result = check({}, { price: undefined });

  assert.equal(result.want, 100n * TOKEN);
  assert.equal(result.maxPayText, "");
  assert.equal(result.maxPay, undefined);
  assert.equal(result.ifMatched, undefined);
  assert.equal(result.ifReserve, undefined);
  assert.equal(result.fee, undefined);
  assert.equal(result.problem, undefined);
  assert.equal(result.ready, false);
});

test("A zero price cannot produce a dollar order quote.", () => {
  const result = check({ side: Side.Usd }, { price: 0n });

  assert.equal(result.ifMatched, undefined);
  assert.equal(result.maxPay, undefined);
  assert.equal(result.ready, false);
});

test("An unreadable want takes priority over payment and address errors.", () => {
  const result = check({ want: "10,00", maxPay: "bad", to: "bad" });

  assert.equal(result.problem, "Enter an amount, for example 10,000.");
  assert.equal(result.ready, false);
});

test("A zero want is not a positive amount.", () => {
  assert.equal(check({ want: "0" }).problem, "Enter an amount, for example 10,000.");
});

test("A want one token unit below the minimum fails before the cover check.", () => {
  const result = check({ want: "99.9999999" }, { cover: amounts(0n, 0n) });

  assert.equal(result.problem, "The smallest order is 100.00 EUR.");
});

test("The minimum message uses the configured amount and wanted currency.", () => {
  const result = check({ side: Side.Usd }, { terms: { ...terms, min_want: 1_250n * TOKEN } });

  assert.equal(result.problem, "The smallest order is 1,250.00 USD.");
});

test("A want exactly at the minimum is accepted.", () => {
  assert.equal(check({ want: "100.00" }).ready, true);
});

test("A want exactly equal to the wanted side's cover is accepted.", () => {
  const result = check({ side: Side.Usd }, { cover: amounts(0n, 100n) });

  assert.equal(result.ready, true);
});

test("A want one token unit above cover fails before payment validation.", () => {
  const result = check({ want: "100.0000001", maxPay: "bad" }, { cover: amounts(100n, 1_000n) });

  assert.equal(result.problem, "The reserve cannot cover an order this large.");
});

test("An unreadable typed payment takes priority over an invalid address.", () => {
  const result = check({ maxPay: "2.00000001", to: "bad" });

  assert.equal(result.problem, "Enter the most you will pay as an amount.");
  assert.equal(result.fee, undefined);
  assert.equal(result.ready, false);
});

test("An explicitly cleared payment does not restore the suggestion.", () => {
  const result = check({ maxPay: "" });

  assert.equal(result.maxPayText, "");
  assert.equal(result.maxPay, undefined);
  assert.equal(result.problem, "Enter the most you will pay as an amount.");
});

test("The exact minimum payment is accepted without rounding it to cents.", () => {
  const minimum = leastMaxPay(Side.Eur, 100n * TOKEN, price, terms);
  const result = check({ maxPay: formatAmount(minimum, 7) });

  assert.equal(result.maxPay, minimum);
  assert.equal(result.ready, true);
});

test("A payment one token unit below the minimum shows the rounded-up dollar cost.", () => {
  const minimum = leastMaxPay(Side.Eur, 100n * TOKEN, price, terms);
  const result = check({ maxPay: formatAmount(minimum - 1n, 7) }, { holdings: amounts(0n, 0n) });

  assert.equal(result.problem, "At today's price this needs at least 202.21 USD.");
  assert.equal(result.ready, false);
});

test("A dollar order reports the minimum payment in euros.", () => {
  const result = check({ side: Side.Usd, maxPay: "50" });

  assert.equal(result.problem, "At today's price this needs at least 50.56 EUR.");
});

test("A payment exactly equal to the paying balance is accepted.", () => {
  const result = check({ maxPay: "250" }, { holdings: amounts(0n, 250n) });

  assert.equal(result.ready, true);
});

test("A payment one token unit above holdings fails before address validation.", () => {
  const result = check({ maxPay: "250.0000001", to: "bad" }, { holdings: amounts(1_000n, 250n) });

  assert.equal(result.problem, "Your account holds 250.00 USD.");
  assert.equal(result.ready, false);
});

test("A suggested payment is checked against the paying balance.", () => {
  const result = check({}, { holdings: amounts(1_000n, 50n) });

  assert.equal(result.problem, "Your account holds 50.00 USD.");
});

test("A dollar order checks euro holdings.", () => {
  const result = check({ side: Side.Usd, maxPay: "100" }, { holdings: amounts(75n, 1_000n) });

  assert.equal(result.problem, "Your account holds 75.00 EUR.");
});

test("Unknown holdings do not prevent an otherwise valid order.", () => {
  assert.equal(check({}, { holdings: undefined }).ready, true);
});

test("An empty recipient needs no address check.", () => {
  const result = check({ to: "" }, { isAddress: () => false });

  assert.equal(result.ready, true);
});

test("A valid recipient is accepted.", () => {
  assert.equal(check({ to: "valid-address" }).ready, true);
});

test("An invalid recipient prevents submission.", () => {
  const result = check({ to: "bad" });

  assert.equal(result.problem, "That is not a Stellar address.");
  assert.equal(result.ready, false);
});

test("A payment alone cannot make an order ready.", () => {
  const result = check({ want: "", maxPay: "250" });

  assert.equal(result.problem, undefined);
  assert.equal(result.ready, false);
});
