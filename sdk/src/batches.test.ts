import assert from "node:assert/strict";
import { test } from "node:test";
import { batchLabelAt, isPaidOut, nextStep, nextUnpaid, phaseOf, secondsToClose, totalsOf } from "./batches.ts";
import { PRICE_SCALE } from "./pricing.ts";
import { type Batch, type Config, type Order, Side, Status } from "./types.ts";

const terms: Config = {
  eur: "EUR",
  usd: "USD",
  oracle: "oracle",
  feed: "feed",
  reserve: "reserve",
  spread_ppm: 5_000,
  standby_ppm: 1_000,
  period: 100n,
  lead: 10n,
  grace: 20n,
  auction_secs: 30n,
  max_move_ppm: 10_000,
  max_orders: 100,
  min_want: 1n,
};

const label = 100;
const price = 2n * PRICE_SCALE;

function order(changes: Partial<Order> = {}): Order {
  return {
    side: Side.Eur,
    owner: "owner",
    to: "recipient",
    want: 100n,
    max_pay: 300n,
    want_sent: false,
    refund_sent: false,
    ...changes,
  };
}

function batch(changes: Partial<Batch> = {}): Batch {
  return {
    status: Status.Open,
    ref_price: price,
    orders: [],
    price: 0n,
    short: Side.Eur,
    sum_eur: 0n,
    sum_usd: 0n,
    remainder: 0n,
    auction_start: 105n,
    cost: 0n,
    spread_ppm: 0,
    ...changes,
  };
}

function paidOrder(): Order {
  return order({ want_sent: true, refund_sent: true });
}

test("The current batch accepts orders until the lead time begins.", () => {
  assert.equal(batchLabelAt(89, terms), 100);
});

test("An order at the exact cutoff goes into the next batch.", () => {
  assert.equal(batchLabelAt(90, terms), 200);
});

test("A batch with no lead time rolls over at its label.", () => {
  assert.equal(batchLabelAt(100, { period: 100n, lead: 0n }), 200);
});

test("A batch that does not exist yet can still accept orders.", () => {
  assert.deepEqual(phaseOf(undefined, label, terms, 89), { phase: "ordering", endsAt: 90 });
});

test("Waiting begins at the exact order cutoff.", () => {
  assert.deepEqual(phaseOf(batch(), label, terms, 90), { phase: "waiting", endsAt: 100 });
});

test("An uncleared batch has no countdown once its label arrives.", () => {
  assert.deepEqual(phaseOf(batch(), label, terms, 100), { phase: "waiting" });
});

test("A missing batch stays waiting after its label passes.", () => {
  assert.deepEqual(phaseOf(undefined, label, terms, 101), { phase: "waiting" });
});

test("The auction deadline runs from the actual auction start.", () => {
  const current = batch({ status: Status.Auction });
  assert.deepEqual(phaseOf(current, label, terms, 134), { phase: "auction", endsAt: 135 });
});

test("The auction switches to delivering at its exact deadline.", () => {
  const current = batch({ status: Status.Auction });
  assert.deepEqual(phaseOf(current, label, terms, 135), { phase: "delivering" });
});

test("A done batch stays in delivery while a refund is outstanding.", () => {
  const current = batch({ status: Status.Done, orders: [paidOrder(), order({ want_sent: true })] });
  assert.deepEqual(phaseOf(current, label, terms, 140), { phase: "delivering" });
});

test("A done batch is delivered once every transfer is complete.", () => {
  const current = batch({ status: Status.Done, orders: [paidOrder(), paidOrder()] });
  assert.deepEqual(phaseOf(current, label, terms, 140), { phase: "delivered" });
});

test("A void batch is refunded only once every payout has gone out.", () => {
  const current = batch({ status: Status.Void, orders: [order()] });
  assert.deepEqual(phaseOf(current, label, terms, 140), { phase: "refunding" });
  const paidBack = batch({ status: Status.Void, orders: [paidOrder()] });
  assert.deepEqual(phaseOf(paidBack, label, terms, 140), { phase: "refunded" });
});

test("An empty open batch is not paid out.", () => {
  assert.equal(isPaidOut(batch()), false);
});

test("An auction cannot be paid out before it finishes.", () => {
  assert.equal(isPaidOut(batch({ status: Status.Auction, orders: [paidOrder()] })), false);
});

test("An empty done batch has nothing left to pay.", () => {
  assert.equal(isPaidOut(batch({ status: Status.Done })), true);
});

test("A missing wanted transfer keeps a done batch unpaid.", () => {
  const current = batch({ status: Status.Done, orders: [order({ refund_sent: true })] });
  assert.equal(isPaidOut(current), false);
});

test("A void batch is paid out once both transfer flags are set.", () => {
  assert.equal(isPaidOut(batch({ status: Status.Void, orders: [paidOrder()] })), true);
});

test("A missing batch has zero totals and no short side.", () => {
  assert.deepEqual(totalsOf(undefined, price), {
    eur: 0n,
    usd: 0n,
    eurValue: 0n,
    usdValue: 0n,
    matched: 0n,
    gap: 0n,
    short: undefined,
    matchedShare: 0,
    eurShare: 0,
    usdShare: 0,
  });
});

test("An empty batch has a zero matched share.", () => {
  assert.equal(totalsOf(batch(), price).matchedShare, 0);
});

test("Open totals add wants by side and compare them in euros.", () => {
  const current = batch({
    orders: [order({ want: 60n }), order({ want: 40n }), order({ side: Side.Usd, want: 150n })],
  });

  assert.deepEqual(totalsOf(current, price), {
    eur: 100n,
    usd: 150n,
    eurValue: 100n,
    usdValue: 75n,
    matched: 75n,
    gap: 25n,
    short: Side.Eur,
    matchedShare: 0.75,
    eurShare: 1,
    usdShare: 0.75,
  });
});

test("Cleared totals exclude priced-out wants and use the clearing price.", () => {
  const current = batch({
    status: Status.Auction,
    orders: [order({ want: 500n }), order({ want: 50n }), order({ side: Side.Usd, want: 200n })],
    price,
    sum_eur: 50n,
    sum_usd: 200n,
  });

  assert.deepEqual(totalsOf(current, PRICE_SCALE), {
    eur: 50n,
    usd: 200n,
    eurValue: 50n,
    usdValue: 100n,
    matched: 50n,
    gap: 50n,
    short: Side.Usd,
    matchedShare: 0.5,
    eurShare: 0.5,
    usdShare: 1,
  });
});

test("A cleared batch can exclude every order.", () => {
  const current = batch({ status: Status.Done, price, orders: [order()] });
  assert.deepEqual(totalsOf(current, price), totalsOf(undefined, price));
});

test("Equal values match in full with no short side.", () => {
  const current = batch({ orders: [order(), order({ side: Side.Usd, want: 200n })] });
  const totals = totalsOf(current, price);

  assert.equal(totals.gap, 0n);
  assert.equal(totals.short, undefined);
  assert.equal(totals.matchedShare, 1);
});

test("Dollar conversion rounds down to whole token units.", () => {
  const current = batch({ orders: [order({ side: Side.Usd, want: 3n })] });
  assert.equal(totalsOf(current, price).usdValue, 1n);
});

test("A zero price leaves dollar wants visible without assigning them a euro value.", () => {
  const current = batch({ orders: [order({ side: Side.Usd, want: 200n })] });
  const totals = totalsOf(current, 0n);

  assert.equal(totals.usd, 200n);
  assert.equal(totals.usdValue, 0n);
  assert.equal(totals.matchedShare, 0);
});

test("An open batch cannot clear during the lead time.", () => {
  assert.equal(nextStep(batch(), label, terms, 99), undefined);
});

test("An open batch can clear at its exact label.", () => {
  assert.equal(nextStep(batch(), label, terms, 100), "clear");
});

test("An auction cannot settle before its deadline.", () => {
  assert.equal(nextStep(batch({ status: Status.Auction }), label, terms, 134), undefined);
});

test("An auction can settle at its exact deadline.", () => {
  assert.equal(nextStep(batch({ status: Status.Auction }), label, terms, 135), "settle");
});

test("A done batch needs payment when one order still owes a transfer.", () => {
  const current = batch({ status: Status.Done, orders: [paidOrder(), order({ want_sent: true })] });
  assert.equal(nextStep(current, label, terms, 140), "pay");
});

test("A void batch needs payment while a refund is outstanding.", () => {
  const current = batch({ status: Status.Void, orders: [order({ want_sent: true })] });
  assert.equal(nextStep(current, label, terms, 140), "pay");
});

test("A fully paid batch has no next step.", () => {
  const current = batch({ status: Status.Done, orders: [paidOrder()] });
  assert.equal(nextStep(current, label, terms, 140), undefined);
});

test("An empty void batch needs no payment.", () => {
  assert.equal(nextStep(batch({ status: Status.Void }), label, terms, 140), undefined);
});

test("The next unpaid order is found after the ones already tried, going around the batch.", () => {
  const current = batch({ status: Status.Done, orders: [order(), paidOrder(), order()] });
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((tried) => nextUnpaid(current, tried)),
    [0, 2, 0, 2, 0],
  );
});

test("A batch with nothing left to pay has no next unpaid order.", () => {
  assert.equal(nextUnpaid(batch({ status: Status.Done, orders: [paidOrder()] }), 3), undefined);
});

test("The time to close counts down to the lead time and then starts over with the next batch.", () => {
  assert.deepEqual(
    [0, 89, 90, 91].map((time) => secondsToClose(time, terms)),
    [90, 1, 100, 99],
  );
});
