// The contract's types, as they arrive in TypeScript. They mirror contracts/midfix/src/types.rs.

/** Which token an order wants. It pays with the other one. */
export const Side = { Eur: 0, Usd: 1 } as const;
export type Side = (typeof Side)[keyof typeof Side];
export const otherSide = (side: Side): Side => (side === Side.Eur ? Side.Usd : Side.Eur);

export const Status = { Open: 0, Auction: 1, Done: 2, Void: 3 } as const;
export type Status = (typeof Status)[keyof typeof Status];

/** The desk's terms. Times are in seconds, rates in parts per million, amounts in token units. */
export interface Config {
  eur: string;
  usd: string;
  oracle: string;
  feed: string;
  reserve: string;
  spread_ppm: number;
  standby_ppm: number;
  period: bigint;
  lead: bigint;
  grace: bigint;
  auction_secs: bigint;
  max_move_ppm: number;
  max_orders: number;
  min_want: bigint;
}

export interface Reserve {
  eur_free: bigint;
  eur_locked: bigint;
  usd_free: bigint;
  usd_locked: bigint;
}

export interface Order {
  side: Side;
  owner: string;
  to: string;
  want: bigint;
  max_pay: bigint;
  want_sent: boolean;
  refund_sent: boolean;
}

export interface Batch {
  status: Status;
  ref_price: bigint;
  orders: Order[];
  /** Zero until the batch is cleared. */
  price: bigint;
  /** The side that needs the remainder. */
  short: Side;
  sum_eur: bigint;
  sum_usd: bigint;
  remainder: bigint;
  auction_start: bigint;
  cost: bigint;
  spread_ppm: number;
  filler?: string;
}

export interface Quote {
  price: bigint;
  price_time: bigint;
  batch: bigint;
  at_mid: bigint;
  least_max_pay: bigint;
  cover_left: bigint;
}

/** What a finished order paid and gets back. */
export interface Outcome {
  eligible: boolean;
  fee: bigint;
  pays: bigint;
  refund: bigint;
}
