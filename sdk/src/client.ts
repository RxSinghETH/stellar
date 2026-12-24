// Typed access to the contracts. The SDK reads each contract's interface from the network, so nothing is generated.
import { contract, type Keypair } from "@stellar/stellar-sdk";
import { PASSPHRASE, RPC_URL } from "./network.ts";
import type { Batch, Config, Outcome, Quote, Reserve, Side, Status } from "./types.ts";

type Tx<T> = Promise<contract.AssembledTransaction<T>>;
type Result<T> = contract.Result<T>;

export interface Desk {
  place(args: { owner: string; to: string; side: Side; want: bigint; max_pay: bigint }): Tx<Result<[bigint, number]>>;
  clear(args: { label: bigint }): Tx<Result<Status>>;
  fill(args: { filler: string; label: bigint; min_receive: bigint }): Tx<Result<bigint>>;
  settle(args: { label: bigint }): Tx<Result<void>>;
  pay_out(args: { label: bigint; index: number }): Tx<Result<void>>;
  redirect(args: { label: bigint; index: number; to: string }): Tx<Result<void>>;
  deposit(args: { side: Side; amount: bigint }): Tx<Result<void>>;
  withdraw(args: { side: Side; amount: bigint }): Tx<Result<void>>;
  config(): Tx<Config>;
  reserve(): Tx<Reserve>;
  batch(args: { label: bigint }): Tx<Batch | undefined>;
  recent(): Tx<bigint[]>;
  quote(args: { side: Side; want: bigint }): Tx<Result<Quote>>;
  outcome(args: { label: bigint; index: number }): Tx<Result<Outcome>>;
}

/** The test tokens. Anyone can mint them. */
export interface TestToken {
  mint(args: { to: string; amount: bigint }): Tx<void>;
  balance(args: { id: string }): Tx<bigint>;
}

/** The practice desk's price feed. Anyone can set it. */
export interface PracticeOracle {
  set(args: { price: bigint; timestamp: bigint }): Tx<void>;
}

export type Client<T> = contract.Client & T;

/** An account whose key we never see. Its owner approves each transaction in a wallet. */
export interface Wallet {
  publicKey(): string;
  signTransaction: contract.SignTransaction;
}

/** Whoever sends a transaction: a key held here, or a wallet. */
export type Signer = Keypair | Wallet;

export const isWallet = (signer: Signer): signer is Wallet => "signTransaction" in signer;

export const signerOptions = (signer: Signer) => ({
  publicKey: signer.publicKey(),
  signTransaction: isWallet(signer)
    ? signer.signTransaction
    : contract.basicNodeSigner(signer, PASSPHRASE).signTransaction,
});

/** Opens a contract to send transactions as `signer`. */
export function connect<T>(contractId: string, signer: Signer): Promise<Client<T>> {
  return contract.Client.from<T>({
    contractId,
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
    ...signerOptions(signer),
  });
}

const readers = new Map<string, Promise<contract.Client>>();

/** Opens a contract for reading, once. A failed attempt is forgotten, so the next call tries again. */
export function reader<T>(contractId: string): Promise<Client<T>> {
  let client = readers.get(contractId);
  if (!client) {
    client = contract.Client.from({ contractId, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE });
    client.catch(() => readers.delete(contractId));
    readers.set(contractId, client);
  }
  return client as Promise<Client<T>>;
}
