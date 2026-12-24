// A private desk with short batches and a price we set ourselves, so a whole batch takes a minute instead of six.
import { readFileSync } from "node:fs";
import type { Keypair } from "@stellar/stellar-sdk";
import {
  D, ONE, Side, deploy, newAccount, now, open, other, send, sleep, type Desk, type MockOracle, type Token,
} from "../web/src/midfix.ts";

export const deployment = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
export const PRICE = (108n * D) / 100n;
export const AUCTION = 20;
const LEAD = 5;

export const txLink = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractLink = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;

export async function fastDesk(period: number, funds: bigint) {
  const operator = await newAccount();
  const oracle = await deploy(deployment.wasm.mock_oracle, { resolution: period }, operator);
  const { id } = await deploy(deployment.wasm.midfix, {
    config: {
      eur: deployment.eur, usd: deployment.usd, oracle: oracle.id, feed: "EUR", reserve: operator.publicKey(),
      spread_ppm: 2_000, standby_ppm: 200, period: BigInt(period), lead: BigInt(LEAD), grace: BigInt(period),
      auction_secs: BigInt(AUCTION), max_move_ppm: 20_000, max_orders: 32, min_want: 10n * ONE,
    },
  }, operator);
  const desk = await open<Desk>(id, operator);
  const prices = await open<MockOracle>(oracle.id, operator);
  for (const side of [Side.Eur, Side.Usd]) {
    await give(side, operator.publicKey(), funds, operator);
    (await send(await desk.deposit({ side, amount: funds }))).result.unwrap();
  }
  const publish = async (label: number, price: bigint) => send(await prices.set({ price, timestamp: BigInt(label) }));
  /** Waits for a batch with `room` seconds left, and puts a fresh price on the board so orders can be placed. */
  const openBatch = async (room: number) => {
    for (;;) {
      const label = (Math.floor((now() + LEAD) / period) + 1) * period;
      // The ledger's clock runs a few seconds behind ours, and a price from the future is no price.
      if (now() >= label - period + 8 && label - LEAD - now() >= room) {
        await publish(label - period, PRICE);
        return label;
      }
      await sleep(1000);
    }
  };
  return { id, desk, operator, period, publish, openBatch };
}

const tokenOf = (side: Side) => (side === Side.Eur ? deployment.eur : deployment.usd) as string;

export async function give(side: Side, to: string, amount: bigint, payer: Keypair) {
  const token = await open<Token>(tokenOf(side), payer);
  for (let left = amount; left > 0n; left -= 1_000_000n * ONE) {
    await send(await token.mint({ to, amount: left < 1_000_000n * ONE ? left : 1_000_000n * ONE }));
  }
}

export async function balance(side: Side, id: string): Promise<bigint> {
  return (await (await open<Token>(tokenOf(side))).balance({ id })).result;
}

/** A new account that holds exactly `max_pay` and can place one order with it. */
export async function customer(side: Side, max_pay: bigint) {
  const key = await newAccount();
  await give(other(side), key.publicKey(), max_pay, key);
  return {
    key,
    place: async (desk: string, want: bigint, to: string) => {
      const client = await open<Desk>(desk, key);
      const { result, hash } = await send(await client.place({ owner: key.publicKey(), to, side, want, max_pay }));
      const [batch, index] = result.unwrap();
      return { batch: Number(batch), index: Number(index), hash };
    },
  };
}

export async function until(time: number) {
  while (now() < time) await sleep(500);
}
