// Talks to a Midfix desk. Used by the web app and by the scripts.
import { Address, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder, contract, rpc, scValToNative } from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);

/** Which token an order wants. It pays with the other one. */
export const Side = { Eur: 0, Usd: 1 } as const;
export type Side = (typeof Side)[keyof typeof Side];
export const Status = { Open: 0, Auction: 1, Done: 2, Void: 3 } as const;
export type Status = (typeof Status)[keyof typeof Status];
export const other = (side: Side): Side => (side === Side.Eur ? Side.Usd : Side.Eur);

export const D = 10n ** 14n;
export const PPM = 1_000_000n;
export const ONE = 10_000_000n;

export interface Config {
  eur: string; usd: string; oracle: string; feed: string; reserve: string;
  spread_ppm: number; standby_ppm: number; period: bigint; lead: bigint; grace: bigint; auction_secs: bigint;
  max_move_ppm: number; max_orders: number; min_want: bigint;
}
export interface Reserve { eur_free: bigint; eur_locked: bigint; usd_free: bigint; usd_locked: bigint }
export interface Order {
  side: Side; owner: string; to: string; want: bigint; max_pay: bigint; want_sent: boolean; refund_sent: boolean;
}
export interface Batch {
  status: Status; ref_price: bigint; orders: Order[]; price: bigint; short: Side; sum_eur: bigint; sum_usd: bigint;
  remainder: bigint; auction_start: bigint; cost: bigint; spread_ppm: number; filler?: string;
}
export interface Quote {
  price: bigint; price_time: bigint; batch: bigint; at_mid: bigint; least_max_pay: bigint; cover_left: bigint;
}
export interface Outcome { eligible: boolean; fee: bigint; pays: bigint; refund: bigint }

type Tx<T> = Promise<contract.AssembledTransaction<T>>;
type Res<T> = contract.Result<T>;

export interface Desk {
  place(a: { owner: string; to: string; side: Side; want: bigint; max_pay: bigint }): Tx<Res<[bigint, number]>>;
  clear(a: { label: bigint }): Tx<Res<Status>>;
  fill(a: { filler: string; label: bigint; min_receive: bigint }): Tx<Res<bigint>>;
  settle(a: { label: bigint }): Tx<Res<void>>;
  pay_out(a: { label: bigint; index: number }): Tx<Res<void>>;
  redirect(a: { label: bigint; index: number; to: string }): Tx<Res<void>>;
  deposit(a: { side: Side; amount: bigint }): Tx<Res<void>>;
  withdraw(a: { side: Side; amount: bigint }): Tx<Res<void>>;
  config(): Tx<Config>;
  reserve(): Tx<Reserve>;
  batch(a: { label: bigint }): Tx<Batch | undefined>;
  recent(): Tx<bigint[]>;
  quote(a: { side: Side; want: bigint }): Tx<Res<Quote>>;
  outcome(a: { label: bigint; index: number }): Tx<Res<Outcome>>;
}
export interface Token {
  mint(a: { to: string; amount: bigint }): Tx<void>;
  balance(a: { id: string }): Tx<bigint>;
}
export interface MockOracle {
  set(a: { price: bigint; timestamp: bigint }): Tx<void>;
}

/** Opens a contract. With a key it can send, without one it can only read. */
export function open<T>(contractId: string, key?: Keypair): Promise<contract.Client & T> {
  return contract.Client.from<T>({ contractId, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, ...signer(key) });
}

/** Opens a contract for reading, once. A failed attempt is forgotten, so the next call tries again. */
export function reader<T>(contractId: string): Promise<contract.Client & T> {
  let client = readers.get(contractId);
  if (!client) {
    client = open(contractId);
    readers.set(contractId, client);
    client.catch(() => readers.delete(contractId));
  }
  return client as Promise<contract.Client & T>;
}
const readers = new Map<string, Promise<contract.Client>>();

function signer(key?: Keypair) {
  if (!key) return {};
  return { publicKey: key.publicKey(), ...contract.basicNodeSigner(key, PASSPHRASE) };
}

/** The size of 32 orders in a batch, and the work of reading and writing them. */
const ROOM = { bytes: 16_000, instructions: 15_000_000, fee: 1_000_000n };

/**
 * A transaction declares how much it will write before it runs. Orders share their batch's record, so when somebody
 * else's order lands first, ours writes more than its simulation did and the network refuses it. Declaring room for a
 * full batch avoids that. Unused fee is refunded.
 */
function leaveRoom<T>(tx: contract.AssembledTransaction<T>) {
  const sim = tx.simulation;
  if (!sim || !tx.built || !rpc.Api.isSimulationSuccess(sim)) return;
  const r = sim.transactionData.build().resources;
  const fee = BigInt(sim.minResourceFee) + ROOM.fee;
  const data = sim.transactionData
    .setResources(r.instructions + ROOM.instructions, r.diskReadBytes, r.writeBytes + ROOM.bytes)
    .setResourceFee(fee);
  tx.simulation = { ...sim, transactionData: data, minResourceFee: String(fee) };
  tx.built = rpc.assembleTransaction(tx.built, tx.simulation).build();
  // The SDK signs with this cached copy.
  Object.assign(tx, { simulationTransactionData: data.build() });
}

/** Signs and sends. Returns the result and the transaction hash. Throws if the network refused it. */
export async function send<T>(tx: contract.AssembledTransaction<T>): Promise<{ result: T; hash: string }> {
  leaveRoom(tx);
  const sent = await tx.signAndSend({ force: true });
  const hash = sent.sendTransactionResponse?.hash ?? "";
  const status = sent.getTransactionResponse?.status;
  if (status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`The network refused the transaction (${status ?? sent.sendTransactionResponse?.status}): ${hash}`);
  }
  return { result: sent.result, hash };
}

export async function deploy(wasmHash: string, args: Record<string, unknown>, key: Keypair) {
  const tx = await contract.Client.deploy(args, {
    wasmHash, format: "hex", rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, ...signer(key),
  });
  const { result, hash } = await send(tx);
  return { id: (result as contract.Client).options.contractId, hash };
}

/** Uploads a Wasm file and returns its hash. */
export async function upload(wasm: Uint8Array, key: Keypair): Promise<string> {
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.uploadContractWasm({ wasm })).setTimeout(60).build();
  const ready = await server.prepareTransaction(tx);
  ready.sign(key);
  const sent = await server.sendTransaction(ready);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS || !done.returnValue) throw new Error(`upload failed: ${sent.hash}`);
  return [...(scValToNative(done.returnValue) as Uint8Array)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Creates a new testnet account with free test XLM for fees. */
export async function newAccount(): Promise<Keypair> {
  const key = Keypair.random();
  for (let i = 0; ; i++) {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${key.publicKey()}`).catch(() => undefined);
    if (r?.ok) return key;
    if (i === 4) throw new Error("The testnet faucet (friendbot) did not answer. Try again in a minute.");
    await sleep(2000 * (i + 1));
  }
}

export const isAddress = (text: string) => {
  try { return Boolean(Address.fromString(text)); } catch { return false; }
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const now = () => Math.floor(Date.now() / 1000);

// -------------------------------------------------------------- the same maths as the contract

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** What `amount` of one side's token costs in the other token, at `price` plus a spread. */
export const cost = (side: Side, amount: bigint, price: bigint, spreadPpm = 0n) =>
  side === Side.Eur
    ? ceilDiv(amount * price * (PPM + spreadPpm), D * PPM)
    : ceilDiv(amount * D * (PPM + spreadPpm), price * PPM);

/** What the auction pays for the remainder at `time`, in seconds. */
export function auctionPays(batch: Batch, config: Config, time: number): { spread: bigint; pays: bigint } {
  const elapsed = BigInt(Math.max(0, time - Number(batch.auction_start)));
  const full = BigInt(config.spread_ppm);
  const spread = elapsed >= config.auction_secs ? full : (full * elapsed) / config.auction_secs;
  return { spread, pays: cost(batch.short, batch.remainder, batch.price, spread) };
}

/** Turns "1,234.5" into token units. Returns undefined if it is not a positive amount with at most 7 decimals. */
export function parseAmount(text: string): bigint | undefined {
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,7}))?$/.exec(text.trim());
  if (!m || (!m[1] && !m[2])) return undefined;
  const units = BigInt((m[1] ?? "0").replaceAll(",", "")) * ONE + BigInt((m[2] ?? "").padEnd(7, "0") || "0");
  return units > 0n ? units : undefined;
}

/** Shows token units with `digits` decimals, rounded down (or up, for what someone must pay). */
export function formatAmount(units: bigint, digits = 2, up = false): string {
  const step = 10n ** BigInt(7 - digits);
  const n = units < 0n ? -units : units;
  const cut = up ? ceilDiv(n, step) : n / step;
  const whole = (cut / 10n ** BigInt(digits)).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  const rest = digits ? "." + (cut % 10n ** BigInt(digits)).toString().padStart(digits, "0") : "";
  return (units < 0n && cut > 0n ? "-" : "") + whole + rest;
}
