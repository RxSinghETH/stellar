use soroban_sdk::{contracterror, contracttype, Address, Symbol, Vec};

/// Which token an order wants. It pays with the other one.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Side {
    Eur = 0,
    Usd = 1,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Eur => Side::Usd,
            Side::Usd => Side::Eur,
        }
    }
}

/// The desk's terms. Fixed when the desk is created.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub eur: Address,
    pub usd: Address,
    /// A SEP-40 price oracle with 14 decimals, quoting in US dollars.
    pub oracle: Address,
    /// The euro's symbol at the oracle.
    pub feed: Symbol,
    /// The one address that funds the desk.
    pub reserve: Address,
    /// The reserve's spread over the mid price, in parts per million.
    pub spread_ppm: u32,
    /// The fee for having every order covered, in parts per million of `max_pay`.
    pub standby_ppm: u32,
    /// Seconds between two oracle prices.
    pub period: u64,
    /// Orders close this many seconds before the label of the price they settle at.
    pub lead: u64,
    /// A batch not cleared this long after its label is refunded.
    pub grace: u64,
    pub auction_secs: u64,
    /// A larger move since the batch's first order refunds the batch, in parts per million.
    pub max_move_ppm: u32,
    pub max_orders: u32,
    pub min_want: i128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Reserve {
    pub eur_free: i128,
    pub eur_locked: i128,
    pub usd_free: i128,
    pub usd_locked: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub side: Side,
    pub owner: Address,
    pub to: Address,
    pub want: i128,
    pub max_pay: i128,
    pub want_sent: bool,
    pub refund_sent: bool,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Auction = 1,
    Done = 2,
    Void = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Batch {
    pub status: Status,
    /// The oracle price when the first order arrived.
    pub ref_price: i128,
    pub orders: Vec<Order>,
    /// The settlement price. Zero until the batch is cleared.
    pub price: i128,
    /// The side that needs the remainder.
    pub short: Side,
    /// Sums of `want` over eligible orders.
    pub sum_eur: i128,
    pub sum_usd: i128,
    /// What the orders could not give each other, in the short side's token.
    pub remainder: i128,
    pub auction_start: u64,
    /// What the remainder cost, in the other token, and at which spread.
    pub cost: i128,
    pub spread_ppm: u32,
    /// Who delivered the remainder. None when nothing was needed.
    pub filler: Option<Address>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub price_time: u64,
    /// The batch an order placed now would join.
    pub batch: u64,
    /// The cost at the mid price, without the standby fee.
    pub at_mid: i128,
    /// The smallest `max_pay` the desk accepts right now.
    pub least_max_pay: i128,
    /// What the reserve can still cover of this side's token.
    pub cover_left: i128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Outcome {
    pub eligible: bool,
    pub fee: i128,
    /// What the order paid for its `want`, without the fee.
    pub pays: i128,
    pub refund: i128,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadConfig = 1,
    BadAmount = 2,
    BadAddress = 3,
    /// The oracle has no recent price.
    NoPrice = 4,
    /// `max_pay` is below what the order could cost at the current price.
    LimitTooLow = 5,
    /// The reserve cannot cover this order.
    NoCover = 6,
    BatchFull = 7,
    NoBatch = 8,
    /// The settlement price is not published yet. Try again.
    NotYet = 9,
    WrongStatus = 10,
    AuctionOver = 11,
    AuctionRunning = 12,
    /// The auction pays less than the filler asked for.
    PaysTooLittle = 13,
    NoOrder = 14,
    AlreadyPaid = 15,
    /// The token refused every open transfer of this order.
    TransferFailed = 16,
}
