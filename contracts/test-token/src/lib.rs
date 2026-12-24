//! A worthless token anyone can mint, so the testnet demo needs no faucet account. Never use it with real money.
#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token::TokenInterface, Address, Env, MuxedAddress, String,
};

/// The most one call to `mint` can create: 1,000,000 tokens.
const MINT_LIMIT: i128 = 10_000_000_000_000;
const DAY: u32 = 17_280;

#[contracttype]
enum Key {
    Name,
    Symbol,
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
#[derive(Clone)]
struct Allowance {
    amount: i128,
    until: u32,
}

#[contractevent(data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct TestToken;

#[contractimpl]
impl TestToken {
    pub fn __constructor(env: Env, name: String, symbol: String) {
        env.storage().instance().set(&Key::Name, &name);
        env.storage().instance().set(&Key::Symbol, &symbol);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        assert!((1..=MINT_LIMIT).contains(&amount), "mint between 1 unit and 1,000,000 tokens");
        add(&env, &to, amount);
        Mint { to, amount }.publish(&env);
    }
}

#[contractimpl]
impl TokenInterface for TestToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        allowance(&env, &from, &spender).amount
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, expiration_ledger: u32) {
        from.require_auth();
        assert!(amount >= 0, "negative amount");
        let key = Key::Allowance(from, spender);
        env.storage().temporary().set(&key, &Allowance { amount, until: expiration_ledger });
        let now = env.ledger().sequence();
        if amount > 0 {
            assert!(expiration_ledger >= now, "already expired");
            env.storage().temporary().extend_ttl(&key, expiration_ledger - now, expiration_ledger - now);
        }
    }

    fn balance(env: Env, id: Address) -> i128 {
        balance(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        send(&env, from, to.address(), amount);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        spend_allowance(&env, &from, &spender, amount);
        send(&env, from, to, amount);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        take(&env, &from, amount);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        spend_allowance(&env, &from, &spender, amount);
        take(&env, &from, amount);
    }

    fn decimals(_env: Env) -> u32 {
        7
    }

    fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    fn symbol(env: Env) -> String {
        env.storage().instance().get(&Key::Symbol).unwrap()
    }
}

fn balance(env: &Env, id: &Address) -> i128 {
    env.storage().persistent().get(&Key::Balance(id.clone())).unwrap_or(0)
}

fn set_balance(env: &Env, id: &Address, amount: i128) {
    let key = Key::Balance(id.clone());
    env.storage().persistent().set(&key, &amount);
    env.storage().persistent().extend_ttl(&key, 119 * DAY, 120 * DAY);
    env.storage().instance().extend_ttl(119 * DAY, 120 * DAY);
}

fn add(env: &Env, id: &Address, amount: i128) {
    set_balance(env, id, balance(env, id) + amount);
}

fn take(env: &Env, id: &Address, amount: i128) {
    assert!(amount >= 0, "negative amount");
    let left = balance(env, id) - amount;
    assert!(left >= 0, "balance is too low");
    set_balance(env, id, left);
}

fn send(env: &Env, from: Address, to: Address, amount: i128) {
    take(env, &from, amount);
    add(env, &to, amount);
    Transfer { from, to, amount }.publish(env);
}

fn allowance(env: &Env, from: &Address, spender: &Address) -> Allowance {
    env.storage()
        .temporary()
        .get::<_, Allowance>(&Key::Allowance(from.clone(), spender.clone()))
        .filter(|a| a.until >= env.ledger().sequence())
        .unwrap_or(Allowance { amount: 0, until: 0 })
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let mut left = allowance(env, from, spender);
    assert!(amount >= 0 && left.amount >= amount, "allowance is too low");
    left.amount -= amount;
    env.storage().temporary().set(&Key::Allowance(from.clone(), spender.clone()), &left);
}
