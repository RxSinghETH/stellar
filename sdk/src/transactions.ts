import {
  BASE_FEE,
  contract,
  type Keypair,
  Operation,
  rpc,
  scValToNative,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { signerOptions } from "./client.ts";
import { PASSPHRASE, RPC_URL, server } from "./network.ts";

export interface Sent<T> {
  result: T;
  hash: string;
}

/** The size of 32 orders in a batch, and the work of reading and writing them. */
const FULL_BATCH = { bytes: 16_000, instructions: 15_000_000, fee: 1_000_000n };

/**
 * A transaction declares how much it will write before it runs. Orders share their batch's record, so when somebody
 * else's order lands first, ours writes more than its simulation did and the network refuses it. Declaring room for a
 * full batch avoids that. Unused fee is refunded.
 */
function leaveRoomForOtherOrders<T>(tx: contract.AssembledTransaction<T>) {
  const simulation = tx.simulation;
  if (!simulation || !tx.built || !rpc.Api.isSimulationSuccess(simulation)) return;
  const { instructions, diskReadBytes, writeBytes } = simulation.transactionData.build().resources;
  const fee = BigInt(simulation.minResourceFee) + FULL_BATCH.fee;
  const transactionData = simulation.transactionData
    .setResources(instructions + FULL_BATCH.instructions, diskReadBytes, writeBytes + FULL_BATCH.bytes)
    .setResourceFee(fee);
  tx.simulation = { ...simulation, transactionData, minResourceFee: String(fee) };
  tx.built = rpc.assembleTransaction(tx.built, tx.simulation).build();
  // The SDK signs with this cached copy.
  Object.assign(tx, { simulationTransactionData: transactionData.build() });
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Runs `work` after everything already queued for this account. An account's transactions are numbered in order, so two
 * that are prepared at the same time get the same number and one is refused.
 */
export function inTurn<T>(key: Keypair, work: () => Promise<T>): Promise<T> {
  const account = key.publicKey();
  const turn = (queues.get(account) ?? Promise.resolve()).then(work, work);
  queues.set(account, turn);
  return turn;
}

/** The number of the contract error a simulation ended with, as in contracts/midfix/src/types.rs. */
export function contractError(tx: contract.AssembledTransaction<unknown>): number | undefined {
  if (!tx.simulation || !rpc.Api.isSimulationError(tx.simulation)) return undefined;
  const code = /Error\(Contract, #(\d+)\)/.exec(tx.simulation.error)?.[1];
  return code === undefined ? undefined : Number(code);
}

/** Signs, sends and waits for the ledger. Throws if the contract or the network refuses. */
export async function send<T>(tx: contract.AssembledTransaction<T>): Promise<Sent<T>> {
  leaveRoomForOtherOrders(tx);
  const sent = await tx.signAndSend({ force: true });
  const hash = sent.sendTransactionResponse?.hash ?? "";
  const status = sent.getTransactionResponse?.status ?? sent.sendTransactionResponse?.status;
  if (status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`The network refused the transaction (${status}): ${hash}`);
  }
  return { result: sent.result, hash };
}

/** Like `send`, for calls that return a Result: gives the value, or throws the contract's error. */
export async function sendOk<T>(tx: contract.AssembledTransaction<contract.Result<T>>): Promise<Sent<T>> {
  const { result, hash } = await send(tx);
  return { result: result.unwrap(), hash };
}

export async function deployContract(wasmHash: string, args: Record<string, unknown>, key: Keypair) {
  const tx = await contract.Client.deploy(args, {
    wasmHash,
    format: "hex",
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
    ...signerOptions(key),
  });
  const { result, hash } = await send(tx);
  return { id: result.options.contractId, hash };
}

/** Uploads a Wasm file and returns its hash. */
export async function uploadWasm(wasm: Uint8Array, key: Keypair): Promise<string> {
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(key);
  const { hash } = await server.sendTransaction(prepared);
  const done = await server.pollTransaction(hash, { attempts: 30 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS || !done.returnValue) {
    throw new Error(`The upload failed: ${hash}`);
  }
  const bytes = scValToNative(done.returnValue) as Uint8Array;
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
