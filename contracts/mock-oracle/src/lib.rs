//! A SEP-40 oracle whose prices anyone can set. For tests and local demos only.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Resolution,
    Last,
    Broken,
    At(u64),
}

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn __constructor(env: Env, resolution: u32) {
        env.storage().instance().set(&Key::Resolution, &resolution);
    }

    /// Publishes a price under the label `timestamp`.
    pub fn set(env: Env, price: i128, timestamp: u64) {
        let data = PriceData { price, timestamp };
        env.storage().persistent().set(&Key::At(timestamp), &data);
        env.storage().instance().set(&Key::Last, &data);
    }

    /// Answers questions about the label `asked` with a price that carries another label.
    pub fn set_mislabelled(env: Env, price: i128, asked: u64, timestamp: u64) {
        env.storage().persistent().set(&Key::At(asked), &PriceData { price, timestamp });
    }

    /// Makes every price call fail, to test how a consumer copes.
    pub fn set_broken(env: Env, broken: bool) {
        env.storage().instance().set(&Key::Broken, &broken);
    }

    pub fn decimals(_env: Env) -> u32 {
        14
    }

    pub fn resolution(env: Env) -> u32 {
        env.storage().instance().get(&Key::Resolution).unwrap()
    }

    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        check(&env);
        env.storage().instance().get(&Key::Last)
    }

    pub fn price(env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        check(&env);
        env.storage().persistent().get(&Key::At(timestamp))
    }
}

fn check(env: &Env) {
    if env.storage().instance().get(&Key::Broken).unwrap_or(false) {
        panic!("oracle is down");
    }
}
