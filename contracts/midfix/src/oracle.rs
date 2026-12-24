use crate::math::{MAX_PRICE, MIN_PRICE};
use crate::types::Config;
use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

/// The parts of SEP-40 that Midfix uses.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "OracleClient")]
#[allow(dead_code)]
pub trait Sep40 {
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
}

fn sane(price: &PriceData) -> bool {
    (MIN_PRICE..=MAX_PRICE).contains(&price.price)
}

/// The newest price, if the oracle answers and the price is at most two periods old.
pub fn latest(env: &Env, config: &Config) -> Option<PriceData> {
    let now = env.ledger().timestamp();
    match OracleClient::new(env, &config.oracle).try_lastprice(&Asset::Other(config.feed.clone())) {
        Ok(Ok(Some(p))) if sane(&p) && p.timestamp <= now && now - p.timestamp <= 2 * config.period => Some(p),
        _ => None,
    }
}

/// The price labelled exactly `label`. A failing oracle counts as no price, so it can never trap a batch.
pub fn at(env: &Env, config: &Config, label: u64) -> Option<i128> {
    match OracleClient::new(env, &config.oracle).try_price(&Asset::Other(config.feed.clone()), &label) {
        Ok(Ok(Some(p))) if sane(&p) && p.timestamp == label => Some(p.price),
        _ => None,
    }
}
