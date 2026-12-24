// A desk of our own with short batches and a price we set, so a whole batch takes a minute. Used by demo and stress.
import type { Keypair } from "@stellar/stellar-sdk";
import {
  batchLabelAt,
  connect,
  createAccount,
  type Desk,
  deployContract,
  mint,
  otherSide,
  PRICE_SCALE,
  type PracticeOracle,
  Side,
  send,
  sendOk,
  sleep,
  unixTime,
} from "../../sdk/src/index.ts";
import { deskConfig, fundReserve, readDeployment } from "./deployment.ts";

export const deployment = readDeployment();
/** 1.08 dollars per euro, in every story. */
export const PRICE = (108n * PRICE_SCALE) / 100n;
export const AUCTION = 20;
const LEAD = 5;
/** The ledger's clock runs a few seconds behind ours, and a price from the future is no price. */
const CLOCK_LAG = 8;

export const tokenOf = (side: Side) => (side === Side.Eur ? deployment.eur : deployment.usd);

export async function deployPrivateDesk(period: number, funds: bigint) {
  const operator = await createAccount();
  const oracle = await deployContract(deployment.wasm.mock_oracle, { resolution: period }, operator);
  const config = deskConfig(
    { eur: deployment.eur, usd: deployment.usd, oracle: oracle.id, reserve: operator.publicKey() },
    { period, lead: LEAD, grace: period, auction: AUCTION },
  );
  const { id } = await deployContract(deployment.wasm.midfix, { config }, operator);
  await fundReserve(id, deployment, funds, operator);
  const feed = await connect<PracticeOracle>(oracle.id, operator);

  const publish = async (label: number, price: bigint) => send(await feed.set({ price, timestamp: BigInt(label) }));

  /** Waits for a batch that still takes orders for `room` seconds, and publishes the price they need. */
  async function openBatch(room: number): Promise<number> {
    if (room > period - LEAD - CLOCK_LAG) throw new Error(`A ${period} second batch never has ${room} seconds left`);
    for (;;) {
      const label = batchLabelAt(unixTime(), config);
      const opened = label - period;
      if (unixTime() >= opened + CLOCK_LAG && label - LEAD - unixTime() >= room) {
        await publish(opened, PRICE);
        return label;
      }
      await sleep(1000);
    }
  }

  return { id, client: await connect<Desk>(id, operator), publish, openBatch };
}

/** A new account that holds exactly `maxPay` and can place one order with it. */
export async function createCustomer(side: Side, maxPay: bigint) {
  const key = await createAccount();
  await mint(tokenOf(otherSide(side)), key.publicKey(), maxPay, key);
  return {
    address: key.publicKey(),
    place: (desk: string, want: bigint, to: string) => placeOrder(desk, key, { side, want, maxPay, to }),
  };
}

export async function placeOrder(
  desk: string,
  key: Keypair,
  order: { side: Side; want: bigint; maxPay: bigint; to: string },
) {
  const client = await connect<Desk>(desk, key);
  const { side, want, maxPay, to } = order;
  const { result, hash } = await sendOk(
    await client.place({ owner: key.publicKey(), to, side, want, max_pay: maxPay }),
  );
  return { batch: Number(result[0]), index: Number(result[1]), hash };
}

export async function waitUntil(time: number) {
  while (unixTime() < time) await sleep(500);
}
