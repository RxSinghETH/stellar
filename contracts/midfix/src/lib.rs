//! Midfix: a five-minute fix for stablecoin currency exchange. See docs/SPEC.md.
#![no_std]

pub mod math;
pub mod oracle;
pub mod types;

#[cfg(test)]
extern crate std;
#[cfg(test)]
mod test;

use math::{auction_spread, bound, cost, euros_short, max_pay_for, standby_fee, MAX_MAX_PAY, MAX_WANT, PPM};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, panic_with_error, token::TokenClient, vec, Address, Env, Vec,
};
pub use types::{Batch, Config, Error, Order, Outcome, Quote, Reserve, Side, Status};

const DAY: u32 = 17_280;
/// Batches live at least 119 days after their last change. An archived batch can be restored, not lost.
const KEEP: u32 = 120 * DAY;
const RECENT: u32 = 24;

#[contracttype]
enum Key {
    Config,
    Reserve,
    /// Labels of the newest batches, oldest first.
    Recent,
    Batch(u64),
}

#[contractevent]
pub struct Placed {
    #[topic]
    pub batch: u64,
    #[topic]
    pub owner: Address,
    pub index: u32,
    pub side: Side,
    pub want: i128,
    pub max_pay: i128,
}

#[contractevent]
pub struct Cleared {
    #[topic]
    pub batch: u64,
    pub price: i128,
    pub short: Side,
    pub sum_eur: i128,
    pub sum_usd: i128,
    pub remainder: i128,
}

/// The remainder was delivered, by an auction filler or by the reserve.
#[contractevent]
pub struct Filled {
    #[topic]
    pub batch: u64,
    #[topic]
    pub filler: Address,
    pub remainder: i128,
    pub cost: i128,
    pub spread_ppm: u32,
}

#[contractevent]
pub struct Voided {
    #[topic]
    pub batch: u64,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub batch: u64,
    pub index: u32,
    pub want_sent: bool,
    pub refund_sent: bool,
}

#[contractevent]
pub struct ReserveMoved {
    pub side: Side,
    /// Positive for a deposit, negative for a withdrawal.
    pub amount: i128,
}

#[contract]
pub struct Midfix;

#[contractimpl]
impl Midfix {
    pub fn __constructor(env: Env, config: Config) {
        let oracle = oracle::OracleClient::new(&env, &config.oracle);
        let me = env.current_contract_address();
        let ok = config.eur != config.usd
            && config.reserve != me
            && config.spread_ppm <= 50_000
            && config.standby_ppm <= 50_000
            && config.max_move_ppm > 0
            && config.max_move_ppm <= 200_000
            && config.period > 0
            && config.lead < config.period
            && (config.period..=86_400).contains(&config.grace)
            && (1..=3_600).contains(&config.auction_secs)
            && (1..=32).contains(&config.max_orders)
            && config.min_want > 0
            && config.min_want <= MAX_WANT
            && oracle.decimals() == 14
            && oracle.resolution() as u64 == config.period
            && TokenClient::new(&env, &config.eur).decimals() == 7
            && TokenClient::new(&env, &config.usd).decimals() == 7;
        if !ok {
            panic_with_error!(&env, Error::BadConfig);
        }
        let store = env.storage().instance();
        store.set(&Key::Config, &config);
        store.set(&Key::Reserve, &Reserve::default());
        store.set(&Key::Recent, &Vec::<u64>::new(&env));
    }

    // ---------------------------------------------------------------- orders

    /// Orders exactly `want` of `side`'s token for `to`, for at most `max_pay` of the other token, fee included.
    /// Returns the batch it joined and its place in it. An accepted order is always covered by the reserve.
    pub fn place(
        env: Env,
        owner: Address,
        to: Address,
        side: Side,
        want: i128,
        max_pay: i128,
    ) -> Result<(u64, u32), Error> {
        owner.require_auth();
        let config = config(&env);
        let me = env.current_contract_address();
        if owner == me || to == me {
            return Err(Error::BadAddress);
        }
        if want < config.min_want || want > MAX_WANT || max_pay <= 0 || max_pay > MAX_MAX_PAY {
            return Err(Error::BadAmount);
        }
        let price = oracle::latest(&env, &config).ok_or(Error::NoPrice)?.price;
        let budget = max_pay - standby_fee(max_pay, config.standby_ppm as i128);
        if budget < bound(side, want, price, config.spread_ppm as i128) {
            return Err(Error::LimitTooLow);
        }

        let mut reserve = reserve(&env);
        reserve.lock(side, want)?;

        let label = open_label(&env, &config);
        let mut batch = match load(&env, label) {
            Some(batch) => batch,
            None => {
                remember(&env, label);
                new_batch(&env, price)
            }
        };
        if batch.orders.len() >= config.max_orders {
            return Err(Error::BatchFull);
        }
        let index = batch.orders.len();
        batch.orders.push_back(Order {
            side,
            owner: owner.clone(),
            to,
            want,
            max_pay,
            want_sent: false,
            refund_sent: false,
        });
        save_reserve(&env, &reserve);
        save(&env, label, &batch);

        token(&env, &config, side.other()).transfer(&owner, &me, &max_pay);
        Placed { batch: label, owner, index, side, want, max_pay }.publish(&env);
        Ok((label, index))
    }

    // ------------------------------------------------------------ settlement

    /// Settles batch `label` at the oracle price with that label. Anyone may call it.
    pub fn clear(env: Env, label: u64) -> Result<Status, Error> {
        let config = config(&env);
        let mut batch = load(&env, label).ok_or(Error::NoBatch)?;
        if batch.status != Status::Open {
            return Err(Error::WrongStatus);
        }
        let now = env.ledger().timestamp();
        if now < label {
            return Err(Error::NotYet);
        }
        // Past `grace` even a good price is too old to trade at, so the batch is refunded.
        let price = if now < label + config.grace {
            Some(oracle::at(&env, &config, label).ok_or(Error::NotYet)?)
        } else {
            None
        };
        let calm = |p: &i128| (p - batch.ref_price).abs() * PPM <= batch.ref_price * config.max_move_ppm as i128;
        let Some(price) = price.filter(calm) else {
            void(&env, label, &mut batch);
            return Ok(Status::Void);
        };

        batch.price = price;
        let mut reserve = reserve(&env);
        let (mut all_eur, mut all_usd) = (0, 0);
        for order in batch.orders.iter() {
            let fee = standby_fee(order.max_pay, config.standby_ppm as i128);
            reserve.credit(order.side.other(), fee);
            let sums = match order.side {
                Side::Eur => (&mut all_eur, &mut batch.sum_eur),
                Side::Usd => (&mut all_usd, &mut batch.sum_usd),
            };
            *sums.0 += order.want;
            if eligible(&config, price, &order) {
                *sums.1 += order.want;
            }
        }

        batch.short = if euros_short(batch.sum_eur, batch.sum_usd, price) { Side::Eur } else { Side::Usd };
        let brought = brought_by_long_side(&config, &batch);
        batch.remainder = (batch.sum(batch.short) - brought).max(0);
        // Everything else the reserve had set aside for this batch is free again.
        reserve.unlock(Side::Eur, all_eur);
        reserve.unlock(Side::Usd, all_usd);
        if batch.remainder > 0 {
            reserve.lock(batch.short, batch.remainder)?;
            batch.status = Status::Auction;
            batch.auction_start = now;
        } else {
            finish(&config, &mut batch, &mut reserve);
        }
        save_reserve(&env, &reserve);
        save(&env, label, &batch);
        Cleared {
            batch: label,
            price,
            short: batch.short,
            sum_eur: batch.sum_eur,
            sum_usd: batch.sum_usd,
            remainder: batch.remainder,
        }
        .publish(&env);
        Ok(batch.status)
    }

    /// Delivers the whole remainder and takes what the auction pays now, if that is at least `min_receive`.
    pub fn fill(env: Env, filler: Address, label: u64, min_receive: i128) -> Result<i128, Error> {
        filler.require_auth();
        let config = config(&env);
        let me = env.current_contract_address();
        if filler == me {
            return Err(Error::BadAddress);
        }
        let mut batch = load(&env, label).ok_or(Error::NoBatch)?;
        if batch.status != Status::Auction {
            return Err(Error::WrongStatus);
        }
        let elapsed = env.ledger().timestamp() - batch.auction_start;
        if elapsed >= config.auction_secs {
            return Err(Error::AuctionOver);
        }
        let spread = auction_spread(elapsed, config.auction_secs, config.spread_ppm as i128);
        let receive = cost(batch.short, batch.remainder, batch.price, spread);
        if receive < min_receive {
            return Err(Error::PaysTooLittle);
        }

        let mut reserve = reserve(&env);
        reserve.unlock(batch.short, batch.remainder);
        batch.cost = receive;
        batch.spread_ppm = spread as u32;
        batch.filler = Some(filler.clone());
        finish(&config, &mut batch, &mut reserve);
        save_reserve(&env, &reserve);
        save(&env, label, &batch);

        token(&env, &config, batch.short).transfer(&filler, &me, &batch.remainder);
        token(&env, &config, batch.short.other()).transfer(&me, &filler, &receive);
        filled(&env, label, &batch, filler);
        Ok(receive)
    }

    /// After the auction, the reserve delivers the remainder at its own spread. Anyone may call it.
    pub fn settle(env: Env, label: u64) -> Result<(), Error> {
        let config = config(&env);
        let mut batch = load(&env, label).ok_or(Error::NoBatch)?;
        if batch.status != Status::Auction {
            return Err(Error::WrongStatus);
        }
        if env.ledger().timestamp() - batch.auction_start < config.auction_secs {
            return Err(Error::AuctionRunning);
        }
        batch.cost = cost(batch.short, batch.remainder, batch.price, config.spread_ppm as i128);
        batch.spread_ppm = config.spread_ppm;
        batch.filler = Some(config.reserve.clone());
        let mut reserve = reserve(&env);
        reserve.spend_locked(batch.short, batch.remainder);
        reserve.credit(batch.short.other(), batch.cost);
        finish(&config, &mut batch, &mut reserve);
        save_reserve(&env, &reserve);
        save(&env, label, &batch);
        filled(&env, label, &batch, config.reserve);
        Ok(())
    }

    /// Sends what an order is owed: `want` to its `to`, the refund to its `owner`. Anyone may call it.
    /// If one of the two transfers is refused by the token, the other still goes through and the call can be repeated.
    pub fn pay_out(env: Env, label: u64, index: u32) -> Result<(), Error> {
        let config = config(&env);
        let mut batch = load(&env, label).ok_or(Error::NoBatch)?;
        let mut order = batch.orders.get(index).ok_or(Error::NoOrder)?;
        let outcome = outcome(&config, &batch, &order)?;
        if order.want_sent && order.refund_sent {
            return Err(Error::AlreadyPaid);
        }
        let me = env.current_contract_address();
        let mut moved = false;
        if !order.want_sent {
            order.want_sent = !outcome.eligible
                || matches!(token(&env, &config, order.side).try_transfer(&me, &order.to, &order.want), Ok(Ok(())));
            moved |= order.want_sent && outcome.eligible;
        }
        if !order.refund_sent {
            order.refund_sent = outcome.refund == 0
                || matches!(
                    token(&env, &config, order.side.other()).try_transfer(&me, &order.owner, &outcome.refund),
                    Ok(Ok(()))
                );
            moved |= order.refund_sent;
        }
        if !moved {
            return Err(Error::TransferFailed);
        }
        Paid { batch: label, index, want_sent: order.want_sent, refund_sent: order.refund_sent }.publish(&env);
        batch.orders.set(index, order);
        save(&env, label, &batch);
        Ok(())
    }

    /// Lets the owner send an undelivered `want` to another address, for example when `to` cannot hold the token.
    pub fn redirect(env: Env, label: u64, index: u32, to: Address) -> Result<(), Error> {
        let mut batch = load(&env, label).ok_or(Error::NoBatch)?;
        let mut order = batch.orders.get(index).ok_or(Error::NoOrder)?;
        order.owner.require_auth();
        if to == env.current_contract_address() {
            return Err(Error::BadAddress);
        }
        if order.want_sent {
            return Err(Error::AlreadyPaid);
        }
        order.to = to;
        batch.orders.set(index, order);
        save(&env, label, &batch);
        Ok(())
    }

    // --------------------------------------------------------------- reserve

    pub fn deposit(env: Env, side: Side, amount: i128) -> Result<(), Error> {
        let config = config(&env);
        config.reserve.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let mut reserve = reserve(&env);
        reserve.credit(side, amount);
        save_reserve(&env, &reserve);
        token(&env, &config, side).transfer(&config.reserve, env.current_contract_address(), &amount);
        ReserveMoved { side, amount }.publish(&env);
        Ok(())
    }

    /// Takes back what no order depends on.
    pub fn withdraw(env: Env, side: Side, amount: i128) -> Result<(), Error> {
        let config = config(&env);
        config.reserve.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let mut reserve = reserve(&env);
        reserve.take_free(side, amount)?;
        save_reserve(&env, &reserve);
        token(&env, &config, side).transfer(&env.current_contract_address(), &config.reserve, &amount);
        ReserveMoved { side, amount: -amount }.publish(&env);
        Ok(())
    }

    // ----------------------------------------------------------------- views

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn reserve(env: Env) -> Reserve {
        reserve(&env)
    }

    pub fn batch(env: Env, label: u64) -> Option<Batch> {
        load(&env, label)
    }

    /// Labels of the newest batches, oldest first.
    pub fn recent(env: Env) -> Vec<u64> {
        env.storage().instance().get(&Key::Recent).unwrap()
    }

    pub fn quote(env: Env, side: Side, want: i128) -> Result<Quote, Error> {
        let config = config(&env);
        if want < config.min_want || want > MAX_WANT {
            return Err(Error::BadAmount);
        }
        let p = oracle::latest(&env, &config).ok_or(Error::NoPrice)?;
        Ok(Quote {
            price: p.price,
            price_time: p.timestamp,
            batch: open_label(&env, &config),
            at_mid: cost(side, want, p.price, 0),
            least_max_pay: max_pay_for(
                bound(side, want, p.price, config.spread_ppm as i128),
                config.standby_ppm as i128,
            ),
            cover_left: reserve(&env).free(side),
        })
    }

    /// What a finished order paid and gets back.
    pub fn outcome(env: Env, label: u64, index: u32) -> Result<Outcome, Error> {
        let batch = load(&env, label).ok_or(Error::NoBatch)?;
        let order = batch.orders.get(index).ok_or(Error::NoOrder)?;
        outcome(&config(&env), &batch, &order)
    }
}

impl Reserve {
    fn parts(&mut self, side: Side) -> (&mut i128, &mut i128) {
        match side {
            Side::Eur => (&mut self.eur_free, &mut self.eur_locked),
            Side::Usd => (&mut self.usd_free, &mut self.usd_locked),
        }
    }

    fn free(&self, side: Side) -> i128 {
        match side {
            Side::Eur => self.eur_free,
            Side::Usd => self.usd_free,
        }
    }

    fn credit(&mut self, side: Side, amount: i128) {
        *self.parts(side).0 += amount;
    }

    fn take_free(&mut self, side: Side, amount: i128) -> Result<(), Error> {
        let (free, _) = self.parts(side);
        if *free < amount {
            return Err(Error::NoCover);
        }
        *free -= amount;
        Ok(())
    }

    fn lock(&mut self, side: Side, amount: i128) -> Result<(), Error> {
        self.take_free(side, amount)?;
        *self.parts(side).1 += amount;
        Ok(())
    }

    fn unlock(&mut self, side: Side, amount: i128) {
        self.spend_locked(side, amount);
        self.credit(side, amount);
    }

    fn spend_locked(&mut self, side: Side, amount: i128) {
        *self.parts(side).1 -= amount;
    }
}

impl Batch {
    fn sum(&self, side: Side) -> i128 {
        match side {
            Side::Eur => self.sum_eur,
            Side::Usd => self.sum_usd,
        }
    }
}

fn new_batch(env: &Env, ref_price: i128) -> Batch {
    Batch {
        status: Status::Open,
        ref_price,
        orders: vec![env],
        price: 0,
        short: Side::Eur,
        sum_eur: 0,
        sum_usd: 0,
        remainder: 0,
        auction_start: 0,
        cost: 0,
        spread_ppm: 0,
        filler: None,
    }
}

/// The batch that takes orders now: the first price label more than `lead` seconds away.
fn open_label(env: &Env, config: &Config) -> u64 {
    ((env.ledger().timestamp() + config.lead) / config.period + 1) * config.period
}

fn eligible(config: &Config, price: i128, order: &Order) -> bool {
    let budget = order.max_pay - standby_fee(order.max_pay, config.standby_ppm as i128);
    budget >= bound(order.side, order.want, price, config.spread_ppm as i128)
}

/// What an eligible order pays, without its fee. Only valid once the batch is Done.
fn pays(batch: &Batch, order: &Order) -> i128 {
    if order.side == batch.short {
        let shared = batch.sum(order.side.other()) + batch.cost;
        math::ceil_div(shared * order.want, batch.sum(order.side))
    } else {
        cost(order.side, order.want, batch.price, 0)
    }
}

/// What the side that is not short pays in total. It pays with the token that is short.
fn brought_by_long_side(config: &Config, batch: &Batch) -> i128 {
    let long = batch.short.other();
    batch
        .orders
        .iter()
        .filter(|o| o.side == long && eligible(config, batch.price, o))
        .map(|o| cost(long, o.want, batch.price, 0))
        .sum()
}

/// Marks a batch Done and gives the reserve what rounding left over.
fn finish(config: &Config, batch: &mut Batch, reserve: &mut Reserve) {
    let (short, long) = (batch.short, batch.short.other());
    let brought = brought_by_long_side(config, batch);
    reserve.credit(short, brought + batch.remainder - batch.sum(short));
    let collected: i128 = batch
        .orders
        .iter()
        .filter(|o| o.side == short && eligible(config, batch.price, o))
        .map(|o| pays(batch, &o))
        .sum();
    if batch.sum(short) > 0 {
        reserve.credit(long, collected - batch.sum(long) - batch.cost);
    }
    batch.status = Status::Done;
}

fn void(env: &Env, label: u64, batch: &mut Batch) {
    let mut reserve = reserve(env);
    for order in batch.orders.iter() {
        reserve.unlock(order.side, order.want);
    }
    batch.status = Status::Void;
    save_reserve(env, &reserve);
    save(env, label, batch);
    Voided { batch: label }.publish(env);
}

fn outcome(config: &Config, batch: &Batch, order: &Order) -> Result<Outcome, Error> {
    let fee = standby_fee(order.max_pay, config.standby_ppm as i128);
    match batch.status {
        Status::Void => Ok(Outcome { eligible: false, fee: 0, pays: 0, refund: order.max_pay }),
        Status::Done if eligible(config, batch.price, order) => {
            let pays = pays(batch, order);
            Ok(Outcome { eligible: true, fee, pays, refund: order.max_pay - fee - pays })
        }
        Status::Done => Ok(Outcome { eligible: false, fee, pays: 0, refund: order.max_pay - fee }),
        _ => Err(Error::WrongStatus),
    }
}

fn filled(env: &Env, label: u64, batch: &Batch, filler: Address) {
    Filled { batch: label, filler, remainder: batch.remainder, cost: batch.cost, spread_ppm: batch.spread_ppm }
        .publish(env);
}

fn token<'a>(env: &'a Env, config: &Config, side: Side) -> TokenClient<'a> {
    TokenClient::new(env, if side == Side::Eur { &config.eur } else { &config.usd })
}

fn config(env: &Env) -> Config {
    env.storage().instance().extend_ttl(KEEP - DAY, KEEP);
    env.storage().instance().get(&Key::Config).unwrap()
}

fn reserve(env: &Env) -> Reserve {
    env.storage().instance().get(&Key::Reserve).unwrap()
}

fn save_reserve(env: &Env, reserve: &Reserve) {
    env.storage().instance().set(&Key::Reserve, reserve);
}

fn load(env: &Env, label: u64) -> Option<Batch> {
    env.storage().persistent().get(&Key::Batch(label))
}

fn save(env: &Env, label: u64, batch: &Batch) {
    let key = Key::Batch(label);
    env.storage().persistent().set(&key, batch);
    env.storage().persistent().extend_ttl(&key, KEEP - DAY, KEEP);
}

fn remember(env: &Env, label: u64) {
    let mut recent: Vec<u64> = env.storage().instance().get(&Key::Recent).unwrap();
    if recent.len() >= RECENT {
        recent.pop_front();
    }
    recent.push_back(label);
    env.storage().instance().set(&Key::Recent, &recent);
}
