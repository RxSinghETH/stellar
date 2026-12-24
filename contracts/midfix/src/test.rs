use crate::math::{ceil_div, cost, max_pay_for, standby_fee, D, MAX_PRICE, MAX_WANT, MIN_PRICE, PPM};
use crate::{Config, Error, Midfix, MidfixClient, Side, Status};
use mock_oracle::{MockOracle, MockOracleClient};
use proptest::prelude::*;
use soroban_sdk::testutils::{
    Address as _, EnvTestConfig, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke, StellarAssetContract,
};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{symbol_short, Address, Env, IntoVal};

const ONE: i128 = 10_000_000;
/// 1.08 dollars per euro.
const P: i128 = 108 * D / 100;
/// The label of the first price in every test.
const T0: u64 = 1_800_000_000;
const PERIOD: u64 = 300;
const LEAD: u64 = 60;
const GRACE: u64 = 900;
const AUCTION: u64 = 60;
const SPREAD: i128 = 2_000;
const STANDBY: i128 = 200;
const RESERVE: i128 = 1_000_000_000 * ONE;

struct Desk {
    env: Env,
    desk: MidfixClient<'static>,
    oracle: MockOracleClient<'static>,
    eur: StellarAssetContract,
    usd: StellarAssetContract,
    reserve: Address,
}

impl Desk {
    fn new() -> Self {
        Self::with(|_| {})
    }

    /// A funded desk at T0 + 30 s, with a price at T0. The next batch is T0 + 300.
    fn with(change: impl Fn(&mut Config)) -> Self {
        // Snapshot files are only useful for one-off debugging, and slow the random tests down a lot.
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(T0 + 30);
        let admin = Address::generate(&env);
        let eur = env.register_stellar_asset_contract_v2(admin.clone());
        let usd = env.register_stellar_asset_contract_v2(admin);
        let oracle = MockOracleClient::new(&env, &env.register(MockOracle, (PERIOD as u32,)));
        oracle.set(&P, &T0);
        let reserve = Address::generate(&env);
        let mut config = Config {
            eur: eur.address(),
            usd: usd.address(),
            oracle: oracle.address.clone(),
            feed: symbol_short!("EUR"),
            reserve: reserve.clone(),
            spread_ppm: SPREAD as u32,
            standby_ppm: STANDBY as u32,
            period: PERIOD,
            lead: LEAD,
            grace: GRACE,
            auction_secs: AUCTION,
            max_move_ppm: 20_000,
            max_orders: 32,
            min_want: 10 * ONE,
        };
        change(&mut config);
        let desk = MidfixClient::new(&env, &env.register(Midfix, (config,)));
        let d = Desk { env, desk, oracle, eur, usd, reserve };
        for side in [Side::Eur, Side::Usd] {
            d.mint(side, &d.reserve, RESERVE);
            d.desk.deposit(&side, &RESERVE);
        }
        d
    }

    fn token(&self, side: Side) -> TokenClient<'_> {
        TokenClient::new(&self.env, &if side == Side::Eur { self.eur.address() } else { self.usd.address() })
    }

    fn mint(&self, side: Side, to: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.token(side).address).mint(to, &amount);
    }

    fn balance(&self, side: Side, of: &Address) -> i128 {
        self.token(side).balance(of)
    }

    /// Places an order from a new, exactly funded owner. Returns (batch, index, owner, to).
    fn place(&self, side: Side, want: i128, max_pay: i128) -> (u64, u32, Address, Address) {
        let (owner, to) = (Address::generate(&self.env), Address::generate(&self.env));
        self.mint(side.other(), &owner, max_pay);
        let (batch, index) = self.desk.place(&owner, &to, &side, &want, &max_pay);
        (batch, index, owner, to)
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    /// Publishes a price for `label` and moves to when it can be read.
    fn publish(&self, label: u64, price: i128) {
        self.oracle.set(&price, &label);
        self.at(label + 25);
    }

    /// Rule 1: the desk holds exactly what it owes, for both tokens, over the given batches.
    fn check_solvent(&self, labels: &[u64]) {
        let r = self.desk.reserve();
        assert!(r.eur_free >= 0 && r.eur_locked >= 0 && r.usd_free >= 0 && r.usd_locked >= 0, "negative: {r:?}");
        let (mut eur, mut usd) = (r.eur_free + r.eur_locked, r.usd_free + r.usd_locked);
        let (mut lock_eur, mut lock_usd) = (0, 0);
        let mut owe = |side: Side, amount: i128| *if side == Side::Eur { &mut eur } else { &mut usd } += amount;
        for &label in labels {
            let Some(batch) = self.desk.batch(&label) else { continue };
            for (i, o) in batch.orders.iter().enumerate() {
                match batch.status {
                    Status::Open => owe(o.side.other(), o.max_pay),
                    Status::Auction => owe(o.side.other(), o.max_pay - standby_fee(o.max_pay, STANDBY)),
                    Status::Done | Status::Void => {
                        let out = self.desk.outcome(&label, &(i as u32));
                        if out.eligible && !o.want_sent {
                            owe(o.side, o.want);
                        }
                        if !o.refund_sent {
                            owe(o.side.other(), out.refund);
                        }
                    }
                }
                if batch.status == Status::Open {
                    *if o.side == Side::Eur { &mut lock_eur } else { &mut lock_usd } += o.want;
                }
            }
            if batch.status == Status::Auction {
                *if batch.short == Side::Eur { &mut lock_eur } else { &mut lock_usd } += batch.remainder;
            }
        }
        assert_eq!((r.eur_locked, r.usd_locked), (lock_eur, lock_usd), "locks do not match open orders");
        assert_eq!(self.balance(Side::Eur, &self.desk.address), eur, "euros held and owed differ");
        assert_eq!(self.balance(Side::Usd, &self.desk.address), usd, "dollars held and owed differ");
    }

    fn pay_all(&self, label: u64) {
        for i in 0..self.desk.batch(&label).unwrap().orders.len() {
            self.desk.pay_out(&label, &i);
        }
    }
}

/// A `max_pay` with room to spare at price P.
fn roomy(side: Side, want: i128) -> i128 {
    cost(side, want, P, 20_000)
}

// ------------------------------------------------------------ the story in the README

#[test]
fn opposite_orders_trade_at_mid_and_a_filler_brings_the_rest() {
    let d = Desk::new();
    // Payroll needs 10,000 euros. An importer needs 6,480 dollars, which is 6,000 euros at 1.08.
    let (label, a, payroll, staff) = d.place(Side::Eur, 10_000 * ONE, 11_000 * ONE);
    let (same, b, importer, supplier) = d.place(Side::Usd, 6_480 * ONE, 6_100 * ONE);
    assert_eq!((label, same), (T0 + 300, T0 + 300));
    d.check_solvent(&[label]);

    d.publish(label, P);
    assert_eq!(d.desk.clear(&label), Status::Auction);
    let batch = d.desk.batch(&label).unwrap();
    assert_eq!((batch.short, batch.remainder), (Side::Eur, 4_000 * ONE));
    d.check_solvent(&[label]);

    // Half way through the auction the spread is 0.1%: 4,000 * 1.08 * 1.001 = 4,324.32 dollars.
    d.at(label + 25 + 30);
    let filler = Address::generate(&d.env);
    d.mint(Side::Eur, &filler, 4_000 * ONE);
    assert_eq!(d.desk.try_fill(&filler, &label, &43_243_200_001), Err(Ok(Error::PaysTooLittle)));
    assert_eq!(d.desk.fill(&filler, &label, &43_243_200_000), 43_243_200_000);
    assert_eq!(d.balance(Side::Eur, &filler), 0);
    d.check_solvent(&[label]);

    d.pay_all(label);
    assert_eq!(d.balance(Side::Eur, &staff), 10_000 * ONE);
    assert_eq!(d.balance(Side::Usd, &supplier), 6_480 * ONE);
    // Payroll paid 6,480 at mid and 4,324.32 to the filler, plus the 0.02% fee on 11,000.
    assert_eq!(d.balance(Side::Usd, &payroll), 11_000 * ONE - 108_043_200_000 - 22_000_000);
    assert_eq!(d.balance(Side::Eur, &importer), 100 * ONE - 12_200_000);
    assert_eq!((a, b), (0, 1));
    d.check_solvent(&[label]);
}

/// Sharing a cost can round an order one unit above its plain cost. The bound leaves room for that, so even an
/// order with the smallest accepted `max_pay` can always pay. Without the room, this refund would be negative.
#[test]
fn the_tightest_order_can_always_pay_its_share() {
    let mut above = 0;
    for extra in 0..200 {
        let d = Desk::new();
        let wants = [10 * ONE + 7 * extra, 10 * ONE + 13 * extra + 1, 10 * ONE + 29 * extra + 2];
        let label = T0 + PERIOD;
        for want in wants {
            let least = d.desk.quote(&Side::Eur, &want).least_max_pay;
            d.place(Side::Eur, want, least);
        }
        d.publish(label, P);
        d.desk.clear(&label);
        d.at(label + 25 + AUCTION);
        d.desk.settle(&label);
        for (i, want) in wants.iter().enumerate() {
            let out = d.desk.outcome(&label, &(i as u32));
            assert!(out.eligible && out.refund >= 0);
            above += (out.pays > cost(Side::Eur, *want, P, SPREAD)) as u32;
        }
        d.pay_all(label);
        d.check_solvent(&[label]);
    }
    assert!(above > 0, "this test no longer reaches the rounding it is about");
}

/// The case behind the rounding rule: three opposite orders each round up, and that closes the last units of the gap.
#[test]
fn rounding_can_close_the_last_units_of_a_gap() {
    let d = Desk::new();
    let price = 107_000_000_000_001; // does not divide evenly
    d.oracle.set(&price, &T0);
    let parts = [10 * ONE + 1, 10 * ONE + 2, 10 * ONE + 3];
    let brought: i128 = parts.iter().map(|w| cost(Side::Usd, *w, price, 0)).sum();
    let (label, i, ..) = d.place(Side::Eur, brought, roomy(Side::Eur, brought));
    for want in parts {
        d.place(Side::Usd, want, roomy(Side::Usd, want));
    }
    d.publish(label, price);
    assert_eq!(d.desk.clear(&label), Status::Done);
    let pays = d.desk.outcome(&label, &i).pays;
    assert_eq!(pays, parts.iter().sum::<i128>());
    assert!((1..=4).contains(&(cost(Side::Eur, brought, price, 0) - pays)));
    d.pay_all(label);
    d.check_solvent(&[label]);
}

#[test]
fn a_perfect_match_needs_nobody_else() {
    let d = Desk::new();
    let (label, ..) = d.place(Side::Eur, 1_000 * ONE, 1_100 * ONE);
    d.place(Side::Usd, 1_080 * ONE, 1_050 * ONE);
    d.publish(label, P);
    assert_eq!(d.desk.clear(&label), Status::Done);
    assert_eq!(d.desk.batch(&label).unwrap().filler, None);
    d.pay_all(label);
    d.check_solvent(&[label]);
}

#[test]
fn the_reserve_delivers_when_nobody_bids() {
    for (side, want) in [(Side::Eur, 5_000 * ONE), (Side::Usd, 5_000 * ONE)] {
        let d = Desk::new();
        let (label, i, _, to) = d.place(side, want, roomy(side, want));
        d.publish(label, P);
        d.desk.clear(&label);
        assert_eq!(d.desk.try_settle(&label), Err(Ok(Error::AuctionRunning)));
        d.at(label + 25 + AUCTION);
        let late = Address::generate(&d.env);
        assert_eq!(d.desk.try_fill(&late, &label, &0), Err(Ok(Error::AuctionOver)));
        d.desk.settle(&label);
        assert_eq!(d.desk.outcome(&label, &i).pays, cost(side, want, P, SPREAD));
        d.pay_all(label);
        assert_eq!(d.balance(side, &to), want);
        assert_eq!(d.desk.batch(&label).unwrap().filler, Some(d.reserve.clone()));
        d.check_solvent(&[label]);
    }
}

// ------------------------------------------------------------ taking orders

#[test]
fn orders_close_a_minute_before_the_price() {
    let d = Desk::new();
    d.at(T0 + 239);
    assert_eq!(d.place(Side::Eur, 10 * ONE, 11 * ONE).0, T0 + 300);
    d.at(T0 + 240);
    assert_eq!(d.place(Side::Eur, 10 * ONE, 11 * ONE).0, T0 + 600);
    assert_eq!(d.desk.recent().len(), 2);
}

#[test]
fn the_least_max_pay_is_exact() {
    let d = Desk::new();
    for side in [Side::Eur, Side::Usd] {
        for want in [10 * ONE, 10 * ONE + 1, 123_456_789_123] {
            let least = d.desk.quote(&side, &want).least_max_pay;
            let owner = Address::generate(&d.env);
            d.mint(side.other(), &owner, 2 * least);
            assert_eq!(d.desk.try_place(&owner, &owner, &side, &want, &(least - 1)), Err(Ok(Error::LimitTooLow)));
            d.desk.place(&owner, &owner, &side, &want, &least);
        }
    }
}

#[test]
fn an_order_the_reserve_cannot_cover_is_refused() {
    let d = Desk::new();
    d.desk.withdraw(&Side::Eur, &(RESERVE - 100 * ONE));
    d.place(Side::Eur, 60 * ONE, 70 * ONE);
    let owner = Address::generate(&d.env);
    d.mint(Side::Usd, &owner, 100 * ONE);
    assert_eq!(d.desk.try_place(&owner, &owner, &Side::Eur, &(41 * ONE), &(50 * ONE)), Err(Ok(Error::NoCover)));
    d.desk.place(&owner, &owner, &Side::Eur, &(40 * ONE), &(50 * ONE));
    assert_eq!(d.desk.try_withdraw(&Side::Eur, &1), Err(Ok(Error::NoCover)));
}

#[test]
fn bad_orders_are_refused() {
    let d = Desk::new();
    let a = Address::generate(&d.env);
    let desk = d.desk.address.clone();
    let place = |owner: &Address, to: &Address, want: i128, max: i128| {
        d.desk.try_place(owner, to, &Side::Eur, &want, &max).unwrap_err().unwrap()
    };
    assert_eq!(place(&a, &a, 10 * ONE - 1, 20 * ONE), Error::BadAmount);
    assert_eq!(place(&a, &a, -1, 20 * ONE), Error::BadAmount);
    assert_eq!(place(&a, &a, i128::MAX, i128::MAX), Error::BadAmount);
    assert_eq!(place(&a, &a, 10 * ONE, i128::MAX), Error::BadAmount);
    assert_eq!(place(&a, &a, 10 * ONE, 0), Error::BadAmount);
    assert_eq!(place(&a, &desk, 10 * ONE, 20 * ONE), Error::BadAddress);
    // An owner without the money gets nothing, and leaves nothing behind.
    assert!(d.desk.try_place(&a, &a, &Side::Eur, &(10 * ONE), &(20 * ONE)).is_err());
    assert_eq!(d.desk.batch(&(T0 + 300)), None);
    d.check_solvent(&[T0 + 300]);
}

#[test]
fn a_full_batch_refuses_the_next_order() {
    let d = Desk::with(|c| c.max_orders = 2);
    d.place(Side::Eur, 10 * ONE, 11 * ONE);
    d.place(Side::Eur, 10 * ONE, 11 * ONE);
    let owner = Address::generate(&d.env);
    d.mint(Side::Usd, &owner, 11 * ONE);
    assert_eq!(d.desk.try_place(&owner, &owner, &Side::Eur, &(10 * ONE), &(11 * ONE)), Err(Ok(Error::BatchFull)));
}

#[test]
fn no_orders_without_a_recent_price() {
    let d = Desk::new();
    let a = Address::generate(&d.env);
    d.mint(Side::Usd, &a, 100 * ONE);
    let try_it = || d.desk.try_place(&a, &a, &Side::Eur, &(10 * ONE), &(11 * ONE));
    d.at(T0 + 601);
    assert_eq!(try_it(), Err(Ok(Error::NoPrice)));
    d.at(T0 + 600);
    d.oracle.set_broken(&true);
    assert_eq!(try_it(), Err(Ok(Error::NoPrice)));
    d.oracle.set_broken(&false);
    assert!(try_it().is_ok());
}

// ------------------------------------------------------------ when the price misbehaves

#[test]
fn clearing_waits_for_the_exact_price() {
    let d = Desk::new();
    let (label, ..) = d.place(Side::Eur, 10 * ONE, 11 * ONE);
    d.at(label - 1);
    assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::NotYet)));
    d.at(label + 25);
    assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::NotYet)));
    // A newer price does not replace the missing one.
    d.oracle.set(&P, &(label + 300));
    d.at(label + 325);
    assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::NotYet)));
    // Neither does a price that carries another label.
    d.oracle.set_mislabelled(&P, &label, &(label - 300));
    assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::NotYet)));
    // The right price still counts when it is late.
    d.oracle.set(&(P + D / 1000), &label);
    d.desk.clear(&label);
    assert_eq!(d.desk.batch(&label).unwrap().price, P + D / 1000);
}

/// Even an oracle that publishes ahead of time cannot make a batch settle before its moment.
#[test]
fn a_price_from_the_future_is_not_used() {
    let d = Desk::new();
    let (label, ..) = d.place(Side::Eur, 10 * ONE, 11 * ONE);
    d.oracle.set(&P, &label);
    for early in [59, 30, 1] {
        d.at(label - early);
        assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::NotYet)));
    }
    d.at(label);
    assert_eq!(d.desk.clear(&label), Status::Auction);
}

#[test]
fn a_missing_or_broken_or_wild_price_refunds_everything() {
    for case in 0..6 {
        let d = Desk::new();
        let (label, _, a, _) = d.place(Side::Eur, 100 * ONE, 120 * ONE);
        let (_, _, b, _) = d.place(Side::Usd, 100 * ONE, 120 * ONE);
        match case {
            0 => {}
            1 => {
                d.oracle.set(&P, &label);
                d.oracle.set_broken(&true)
            }
            2 => d.oracle.set(&(P * 103 / 100), &label),
            3 => d.oracle.set(&(P * 97 / 100), &label),
            4 => {} // a good price that arrives after everyone waited long enough
            _ => d.oracle.set(&0, &label),
        }
        if ![2, 3].contains(&case) {
            d.at(label + GRACE - 1);
            assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::NotYet)));
        }
        if [2, 3].contains(&case) {
            d.at(label + 25);
        } else {
            d.at(label + GRACE);
        }
        if case == 4 {
            d.oracle.set(&P, &label);
        }
        assert_eq!(d.desk.clear(&label), Status::Void);
        d.check_solvent(&[label]);
        d.pay_all(label);
        assert_eq!(d.balance(Side::Usd, &a), 120 * ONE);
        assert_eq!(d.balance(Side::Eur, &b), 120 * ONE);
        assert_eq!(d.desk.reserve().eur_free, RESERVE);
        assert_eq!(d.desk.reserve().usd_free, RESERVE);
        d.check_solvent(&[label]);
    }
}

#[test]
fn an_order_priced_out_gets_its_money_back_minus_the_fee() {
    let d = Desk::new();
    let least = d.desk.quote(&Side::Eur, &(1_000 * ONE)).least_max_pay;
    let (label, tight, owner, to) = d.place(Side::Eur, 1_000 * ONE, least);
    let (_, wide, ..) = d.place(Side::Eur, 1_000 * ONE, 1_200 * ONE);
    d.publish(label, P + D / 1000);
    d.desk.clear(&label);
    d.at(label + 25 + AUCTION);
    d.desk.settle(&label);
    assert!(!d.desk.outcome(&label, &tight).eligible && d.desk.outcome(&label, &wide).eligible);
    d.pay_all(label);
    assert_eq!(d.balance(Side::Eur, &to), 0);
    assert_eq!(d.balance(Side::Usd, &owner), least - standby_fee(least, STANDBY));
    d.check_solvent(&[label]);
}

#[test]
fn a_batch_where_everyone_is_priced_out_still_finishes() {
    let d = Desk::new();
    let least = d.desk.quote(&Side::Eur, &(1_000 * ONE)).least_max_pay;
    let (label, ..) = d.place(Side::Eur, 1_000 * ONE, least);
    d.publish(label, P + D / 1000);
    assert_eq!(d.desk.clear(&label), Status::Done);
    d.pay_all(label);
    d.check_solvent(&[label]);
}

// ------------------------------------------------------------ payouts and permissions

#[test]
fn a_blocked_recipient_stops_nobody_else() {
    let d = Desk::new();
    d.eur.issuer().set_flag(IssuerFlags::RevocableFlag);
    let (label, blocked, payer, staff) = d.place(Side::Eur, 100 * ONE, 120 * ONE);
    let (_, fine, _, other) = d.place(Side::Eur, 100 * ONE, 120 * ONE);
    d.publish(label, P);
    d.desk.clear(&label);
    d.at(label + 25 + AUCTION);
    d.desk.settle(&label);
    let eur = StellarAssetClient::new(&d.env, &d.eur.address());
    eur.set_authorized(&staff, &false);

    d.desk.pay_out(&label, &blocked); // the payer's change goes out, the euros wait
    assert!(d.balance(Side::Usd, &payer) > 0);
    assert_eq!(d.desk.try_pay_out(&label, &blocked), Err(Ok(Error::TransferFailed)));
    d.desk.pay_out(&label, &fine);
    assert_eq!(d.balance(Side::Eur, &other), 100 * ONE);
    d.check_solvent(&[label]);

    eur.set_authorized(&staff, &true);
    d.desk.pay_out(&label, &blocked);
    assert_eq!(d.balance(Side::Eur, &staff), 100 * ONE);
    assert_eq!(d.desk.try_pay_out(&label, &blocked), Err(Ok(Error::AlreadyPaid)));
    d.check_solvent(&[label]);
}

#[test]
fn the_owner_can_redirect_what_was_not_delivered() {
    let d = Desk::new();
    let (label, i, owner, to) = d.place(Side::Eur, 100 * ONE, 120 * ONE);
    let other = Address::generate(&d.env);
    assert_eq!(d.desk.try_redirect(&label, &i, &d.desk.address), Err(Ok(Error::BadAddress)));
    d.desk.redirect(&label, &i, &other);
    assert_eq!(d.env.auths()[0].0, owner);
    d.publish(label, P);
    d.desk.clear(&label);
    d.at(label + 25 + AUCTION);
    d.desk.settle(&label);
    d.pay_all(label);
    assert_eq!((d.balance(Side::Eur, &to), d.balance(Side::Eur, &other)), (0, 100 * ONE));
    assert_eq!(d.desk.try_redirect(&label, &i, &to), Err(Ok(Error::AlreadyPaid)));
}

#[test]
fn every_step_happens_once_and_in_order() {
    let d = Desk::new();
    let (label, i, ..) = d.place(Side::Eur, 100 * ONE, 120 * ONE);
    let filler = Address::generate(&d.env);
    d.mint(Side::Eur, &filler, 1_000 * ONE);
    assert_eq!(d.desk.try_pay_out(&label, &i), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_fill(&filler, &label, &0), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_settle(&label), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_clear(&(label + 300)), Err(Ok(Error::NoBatch)));
    d.publish(label, P);
    d.desk.clear(&label);
    assert_eq!(d.desk.try_clear(&label), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_pay_out(&label, &i), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_fill(&filler, &label, &(109 * ONE)), Err(Ok(Error::PaysTooLittle)));
    d.desk.fill(&filler, &label, &0);
    assert_eq!(d.desk.try_fill(&filler, &label, &0), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_settle(&label), Err(Ok(Error::WrongStatus)));
    assert_eq!(d.desk.try_pay_out(&label, &9), Err(Ok(Error::NoOrder)));
}

#[test]
fn only_the_right_person_can_move_their_money() {
    let d = Desk::new();
    let (owner, thief) = (Address::generate(&d.env), Address::generate(&d.env));
    d.mint(Side::Usd, &owner, 100 * ONE);
    // The thief signs calls that would move someone else's money.
    let sign = |name: &'static str, args: soroban_sdk::Vec<soroban_sdk::Val>| {
        d.env.set_auths(&[]);
        d.env.mock_auths(&[MockAuth {
            address: &thief,
            invoke: &MockAuthInvoke { contract: &d.desk.address, fn_name: name, args, sub_invokes: &[] },
        }]);
    };
    sign("place", (&owner, &thief, Side::Eur, 10 * ONE, 11 * ONE).into_val(&d.env));
    assert!(d.desk.try_place(&owner, &thief, &Side::Eur, &(10 * ONE), &(11 * ONE)).is_err());
    sign("withdraw", (Side::Eur, ONE).into_val(&d.env));
    assert!(d.desk.try_withdraw(&Side::Eur, &ONE).is_err());
    d.env.mock_all_auths();
    let (label, i) = d.desk.place(&owner, &owner, &Side::Eur, &(10 * ONE), &(11 * ONE));
    sign("redirect", (label, i, &thief).into_val(&d.env));
    assert!(d.desk.try_redirect(&label, &i, &thief).is_err());
    sign("deposit", (Side::Eur, ONE).into_val(&d.env));
    assert!(d.desk.try_deposit(&Side::Eur, &ONE).is_err());
}

#[test]
fn a_bad_configuration_is_refused() {
    let bad: [fn(&mut Config); 11] = [
        |c| c.eur = c.usd.clone(),
        |c| c.period = 60, // not the oracle's
        |c| c.lead = c.period,
        |c| c.grace = 0,
        |c| c.grace = u64::MAX,
        |c| c.auction_secs = 0,
        |c| c.auction_secs = u64::MAX,
        |c| c.standby_ppm = 50_001,
        |c| c.max_orders = 33,
        |c| c.min_want = 0,
        |c| c.spread_ppm = 50_001,
    ];
    for change in bad {
        assert!(std::panic::catch_unwind(|| Desk::with(change)).is_err());
    }
}

/// The largest orders at both ends of the price range settle without overflow, on the dearest allowed terms.
#[test]
fn the_extremes_settle() {
    for price in [MIN_PRICE, MAX_PRICE] {
        for side in [Side::Eur, Side::Usd] {
            let d = Desk::with(|c| {
                c.spread_ppm = 50_000;
                c.standby_ppm = 50_000;
            });
            d.mint(side, &d.reserve, 32 * MAX_WANT);
            d.desk.deposit(&side, &(32 * MAX_WANT));
            d.oracle.set(&price, &T0);
            let label = T0 + PERIOD;
            for _ in 0..32 {
                d.place(side, MAX_WANT, d.desk.quote(&side, &MAX_WANT).least_max_pay);
            }
            d.publish(label, price);
            assert_eq!(d.desk.clear(&label), Status::Auction);
            d.at(label + 25 + AUCTION);
            d.desk.settle(&label);
            d.pay_all(label);
            let r = d.desk.reserve();
            assert_eq!(r.eur_free, d.balance(Side::Eur, &d.desk.address));
            assert_eq!(r.usd_free, d.balance(Side::Usd, &d.desk.address));
        }
    }
}

// ------------------------------------------------------------ against the second implementation

/// Runs every batch in vectors.txt through the contract and compares each payout with tools/reference.py.
fn compare_with_reference(part: usize) {
    let text = include_str!("vectors.txt");
    let mut batches: std::vec::Vec<(std::vec::Vec<&str>, std::vec::Vec<std::vec::Vec<&str>>)> = std::vec![];
    for line in text.lines() {
        let f: std::vec::Vec<&str> = line.split(' ').collect();
        if f[0] == "B" {
            batches.push((f, std::vec![]));
        } else {
            batches.last_mut().unwrap().1.push(f);
        }
    }
    assert_eq!(batches.len(), 400);
    let n = |s: &str| s.parse::<i128>().unwrap();
    let side = |s: &str| if s == "EUR" { Side::Eur } else { Side::Usd };
    for (b, orders) in batches.iter().skip(part).step_by(4) {
        let d = Desk::with(|_| {});
        for s in [Side::Eur, Side::Usd] {
            d.mint(s, &d.reserve, RESERVE * 10);
            d.desk.deposit(&s, &(RESERVE * 10));
        }
        d.oracle.set(&n(b[1]), &T0);
        let label = T0 + PERIOD;
        let mut people = std::vec![];
        for o in orders {
            people.push(d.place(side(o[1]), n(o[2]), n(o[3])));
        }
        d.publish(label, n(b[2]));
        let status = d.desk.clear(&label);
        let elapsed: u64 = b[3].parse().unwrap();
        d.at(label + 25 + elapsed);
        if status == Status::Auction {
            if elapsed < AUCTION {
                let filler = Address::generate(&d.env);
                d.mint(side(b[4]), &filler, n(b[5]));
                assert_eq!(d.desk.fill(&filler, &label, &0), n(b[6]));
            } else {
                d.desk.settle(&label);
            }
        }
        let batch = d.desk.batch(&label).unwrap();
        assert_eq!(
            (batch.status, batch.short, batch.remainder, batch.cost),
            (Status::Done, side(b[4]), n(b[5]), n(b[6]))
        );
        d.check_solvent(&[label]);
        for (o, (_, i, owner, to)) in orders.iter().zip(&people) {
            let out = d.desk.outcome(&label, i);
            assert_eq!((out.eligible, out.pays, out.refund), (o[4] == "1", n(o[5]), n(o[6])));
            d.desk.pay_out(&label, i);
            assert_eq!(d.balance(side(o[1]), to), if out.eligible { n(o[2]) } else { 0 });
            assert_eq!(d.balance(side(o[1]).other(), owner), out.refund);
        }
        d.check_solvent(&[label]);
        // With every order paid, the desk holds the reserve and nothing else.
        let r = d.desk.reserve();
        assert_eq!(
            (r.eur_free, r.usd_free),
            (d.balance(Side::Eur, &d.desk.address), d.balance(Side::Usd, &d.desk.address))
        );
    }
}

#[test]
fn matches_the_reference_model_1() {
    compare_with_reference(0);
}
#[test]
fn matches_the_reference_model_2() {
    compare_with_reference(1);
}
#[test]
fn matches_the_reference_model_3() {
    compare_with_reference(2);
}
#[test]
fn matches_the_reference_model_4() {
    compare_with_reference(3);
}

// ------------------------------------------------------------ random sequences

#[derive(Clone, Debug)]
enum Step {
    Place {
        eur: bool,
        want: i128,
        slack: i128,
    },
    /// Adds the order that cancels the open batch out to within a few units.
    Balance {
        off: i128,
    },
    Wait(u64),
    Publish {
        move_ppm: i128,
    },
    Break(bool),
    Clear(usize),
    Fill(usize),
    Settle(usize),
    PayOut(usize, u32),
    Withdraw {
        eur: bool,
        share: i128,
    },
}

fn step() -> impl Strategy<Value = Step> {
    prop_oneof![
        6 => (any::<bool>(), 10 * ONE..2_000_000 * ONE, 0i128..30_000)
            .prop_map(|(eur, want, slack)| Step::Place { eur, want, slack }),
        3 => (-3i128..=3).prop_map(|off| Step::Balance { off }),
        4 => (1u64..200).prop_map(Step::Wait),
        5 => (-25_000i128..25_000).prop_map(|move_ppm| Step::Publish { move_ppm }),
        1 => any::<bool>().prop_map(Step::Break),
        5 => (0usize..4).prop_map(Step::Clear),
        3 => (0usize..4).prop_map(Step::Fill),
        3 => (0usize..4).prop_map(Step::Settle),
        4 => ((0usize..4), 0u32..6).prop_map(|(b, i)| Step::PayOut(b, i)),
        1 => (any::<bool>(), 1i128..100).prop_map(|(eur, share)| Step::Withdraw { eur, share }),
    ]
}

/// Random sequences per test. Set SEQUENCES for a longer search.
fn sequences() -> u32 {
    std::env::var("SEQUENCES").ok().and_then(|n| n.parse().ok()).unwrap_or(1_500)
}

/// After every step the desk is solvent. At the end every batch finishes and everyone is paid exactly.
fn survives(steps: std::vec::Vec<Step>) {
    let d = Desk::new();
    let side = |eur: bool| if eur { Side::Eur } else { Side::Usd };
    let mut now = T0 + 30;
    let mut price = P;
    let mut labels: std::vec::Vec<u64> = std::vec![];
    let mut people = std::vec![];
    let pick = |labels: &[u64], n: usize| labels.iter().rev().nth(n).copied().unwrap_or(T0);
    for s in steps {
        let s = match s {
            Step::Balance { off } => {
                let orders = labels.last().and_then(|l| d.desk.batch(l)).map(|b| b.orders);
                let sum = |side: Side| -> i128 {
                    orders.iter().flat_map(|o| o.iter()).filter(|o| o.side == side).map(|o| o.want).sum()
                };
                let (eur, usd) = (sum(Side::Eur), sum(Side::Usd));
                if eur * price > usd * D {
                    Step::Place { eur: false, want: eur * price / D - usd + off, slack: 40_000 }
                } else {
                    Step::Place { eur: true, want: usd * D / price - eur + off, slack: 40_000 }
                }
            }
            s => s,
        };
        match s {
            Step::Balance { .. } => unreachable!(),
            Step::Place { eur, want, slack } => {
                let side = side(eur);
                if let Ok(Ok(q)) = d.desk.try_quote(&side, &want) {
                    let max_pay = q.least_max_pay + q.least_max_pay * slack / PPM;
                    let (owner, to) = (Address::generate(&d.env), Address::generate(&d.env));
                    d.mint(side.other(), &owner, max_pay);
                    if let Ok(Ok((label, i))) = d.desk.try_place(&owner, &to, &side, &want, &max_pay) {
                        assert_eq!(label, q.batch);
                        if !labels.contains(&label) {
                            labels.push(label);
                        }
                        people.push((label, i, side, want, max_pay, owner, to));
                    }
                }
            }
            Step::Wait(s) => {
                now += s;
                d.at(now);
            }
            Step::Publish { move_ppm } => {
                price = (price + price * move_ppm / PPM / 4).clamp(D / 2, 2 * D);
                let label = (now / PERIOD + 1) * PERIOD;
                now = label + 25;
                d.oracle.set(&price, &label);
                d.at(now);
            }
            Step::Break(b) => d.oracle.set_broken(&b),
            Step::Clear(n) => {
                let _ = d.desk.try_clear(&pick(&labels, n));
            }
            Step::Fill(n) => {
                let label = pick(&labels, n);
                if let Some(b) = d.desk.batch(&label) {
                    let filler = Address::generate(&d.env);
                    d.mint(b.short, &filler, b.remainder.max(1));
                    let _ = d.desk.try_fill(&filler, &label, &0);
                }
            }
            Step::Settle(n) => {
                let _ = d.desk.try_settle(&pick(&labels, n));
            }
            Step::PayOut(n, i) => {
                let _ = d.desk.try_pay_out(&pick(&labels, n), &i);
            }
            Step::Withdraw { eur, share } => {
                let r = d.desk.reserve();
                let free = if eur { r.eur_free } else { r.usd_free };
                assert!(d.desk.try_withdraw(&side(eur), &(free + 1)).is_err());
                d.desk.withdraw(&side(eur), &(free * share / 100).max(1));
            }
        }
        d.check_solvent(&labels);
    }

    // Rule 5: whatever happened, time alone lets every batch finish.
    d.at(now + PERIOD + LEAD + GRACE);
    for &label in &labels {
        if d.desk.batch(&label).unwrap().status == Status::Open {
            d.desk.clear(&label);
        }
    }
    d.at(now + PERIOD + LEAD + GRACE + AUCTION);
    for &label in &labels {
        if d.desk.batch(&label).unwrap().status == Status::Auction {
            d.desk.settle(&label);
        }
        for i in 0..d.desk.batch(&label).unwrap().orders.len() {
            let o = d.desk.batch(&label).unwrap().orders.get(i).unwrap();
            if !(o.want_sent && o.refund_sent) {
                d.desk.pay_out(&label, &i);
            }
        }
    }
    d.check_solvent(&labels);

    // Rules 2 and 3.
    for (label, i, side, want, max_pay, owner, to) in &people {
        let (out, b) = (d.desk.outcome(label, i), d.desk.batch(label).unwrap());
        let (got, back) = (d.balance(*side, to), d.balance(side.other(), owner));
        if b.status == Status::Void {
            assert_eq!((got, back), (0, *max_pay));
        } else if out.eligible {
            assert_eq!(got, *want);
            assert_eq!(back, max_pay - out.fee - out.pays);
            assert!(back >= 0);
            // At least the mid price, at most the reserve's price, to within rounding. Each opposite order rounds what
            // it brings up by less than one unit. When that alone closes the gap, this side shares those units.
            let opposite = b.orders.iter().filter(|o| o.side != *side).count() as i128;
            assert!(out.pays >= cost(*side, *want, b.price, 0) - 1 - cost(*side, opposite, b.price, 0));
            assert!(out.pays <= cost(*side, *want, b.price, SPREAD) + 2);
        } else {
            assert_eq!((got, back), (0, max_pay - out.fee));
        }
    }
    let r = d.desk.reserve();
    assert_eq!((r.eur_locked, r.usd_locked), (0, 0));
}

proptest! {
    #![proptest_config(ProptestConfig { cases: sequences(), failure_persistence: None, ..ProptestConfig::default() })]
    #[test]
    fn random_sequences_1(steps in proptest::collection::vec(step(), 1..45)) { survives(steps); }
    #[test]
    fn random_sequences_2(steps in proptest::collection::vec(step(), 1..45)) { survives(steps); }
    #[test]
    fn random_sequences_3(steps in proptest::collection::vec(step(), 1..45)) { survives(steps); }
    #[test]
    fn random_sequences_4(steps in proptest::collection::vec(step(), 1..45)) { survives(steps); }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 20_000, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn the_smallest_max_pay_is_smallest(budget in 1i128..1_000_000_000_000_000, fee in 0i128..50_000) {
        let m = max_pay_for(budget, fee);
        prop_assert!(m - standby_fee(m, fee) >= budget);
        prop_assert!(m - 1 - standby_fee(m - 1, fee) < budget);
    }

    #[test]
    fn rounding_always_goes_against_the_payer(a in 0i128..1_000_000_000_000, b in 1i128..1_000_000_000) {
        let c = ceil_div(a, b);
        prop_assert!(c * b >= a && (c - 1) * b < a);
    }
}
