//! Pricing. Pure integer maths, no storage and no tokens, so it can be checked on its own.
//! Every rounding goes against the payer, never against the desk.

use crate::types::Side;

/// Price scale of the oracle: a price is US dollars per euro times `D`.
pub const D: i128 = 100_000_000_000_000;
/// Fees and spreads are in parts per million.
pub const PPM: i128 = 1_000_000;

/// The largest `want` of one order, in token units (100 million tokens). Together with the price range it keeps
/// every product below i128, with 32 orders in a batch.
pub const MAX_WANT: i128 = 1_000_000_000_000_000;
/// The largest `max_pay`: a full-size order at the most extreme price, with the highest spread and fee.
pub const MAX_MAX_PAY: i128 = MAX_WANT * 111;
pub const MIN_PRICE: i128 = D / 100;
pub const MAX_PRICE: i128 = D * 10;

pub fn ceil_div(a: i128, b: i128) -> i128 {
    (a + b - 1) / b
}

pub fn standby_fee(max_pay: i128, standby_ppm: i128) -> i128 {
    ceil_div(max_pay * standby_ppm, PPM)
}

/// What `amount` of one side's token costs in the other token, at price `p` plus `spread_ppm`.
pub fn cost(side: Side, amount: i128, p: i128, spread_ppm: i128) -> i128 {
    match side {
        Side::Eur => ceil_div(amount * p * (PPM + spread_ppm), D * PPM),
        Side::Usd => ceil_div(amount * D * (PPM + spread_ppm), p * PPM),
    }
}

/// The most an order can cost at price `p`. The two extra units cover rounding when a side shares its cost.
pub fn bound(side: Side, want: i128, p: i128, spread_ppm: i128) -> i128 {
    cost(side, want, p, spread_ppm) + 2
}

/// The smallest `max_pay` whose budget, after the standby fee, is at least `budget`.
pub fn max_pay_for(budget: i128, standby_ppm: i128) -> i128 {
    ceil_div(budget * PPM, PPM - standby_ppm)
}

/// The auction's spread after `elapsed` of `duration` seconds, rounded down to a whole part per million.
pub fn auction_spread(elapsed: u64, duration: u64, spread_ppm: i128) -> i128 {
    if elapsed >= duration {
        spread_ppm
    } else {
        spread_ppm * elapsed as i128 / duration as i128
    }
}

/// True when euros are short: the euros wanted are worth more than the dollars wanted.
pub fn euros_short(sum_eur: i128, sum_usd: i128, p: i128) -> bool {
    sum_eur * p > sum_usd * D
}
