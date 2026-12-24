import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { type Config, connect, createAccount, type Desk, mint, Side, sendOk, TOKEN } from "../../sdk/src/index.ts";

export interface DeskAddress {
  desk: string;
  oracle: string;
}

/** deployments/testnet.json: everything the app and the scripts need to find the contracts. */
export interface Deployment {
  network: "testnet";
  eur: string;
  usd: string;
  reserve: string;
  /** Settles at Reflector's euro price, every five minutes. */
  live: DeskAddress;
  /** The same contract with short batches. Its price feed can be set by anyone. */
  practice: DeskAddress;
  wasm: { midfix: string; mock_oracle: string; test_token: string };
}

const DEPLOYMENT = new URL("../../deployments/testnet.json", import.meta.url);
/** Test keys only, and not in git. */
const KEYS = new URL("../../deployments/keys.local.json", import.meta.url);

export const readDeployment = (): Deployment => JSON.parse(readFileSync(DEPLOYMENT, "utf8"));

export const saveDeployment = (deployment: Deployment) =>
  writeFileSync(DEPLOYMENT, `${JSON.stringify(deployment, null, 2)}\n`);

export async function reserveKey(): Promise<Keypair> {
  if (existsSync(KEYS)) return Keypair.fromSecret(JSON.parse(readFileSync(KEYS, "utf8")).reserve);
  const key = await createAccount();
  writeFileSync(KEYS, `${JSON.stringify({ reserve: key.secret() })}\n`, { mode: 0o600 });
  return key;
}

/** The terms every Midfix desk here shares. Only the timing differs. */
export function deskConfig(
  place: Pick<Config, "eur" | "usd" | "oracle" | "reserve">,
  timing: { period: number; lead: number; grace: number; auction: number },
): Config {
  return {
    ...place,
    feed: "EUR",
    spread_ppm: 2_000,
    standby_ppm: 200,
    period: BigInt(timing.period),
    lead: BigInt(timing.lead),
    grace: BigInt(timing.grace),
    auction_secs: BigInt(timing.auction),
    max_move_ppm: 20_000,
    max_orders: 32,
    min_want: 100n * TOKEN,
  };
}

/** Mints `amount` of both tokens to the reserve and deposits them. */
export async function fundReserve(desk: string, tokens: { eur: string; usd: string }, amount: bigint, key: Keypair) {
  const client = await connect<Desk>(desk, key);
  for (const [side, token] of [
    [Side.Eur, tokens.eur],
    [Side.Usd, tokens.usd],
  ] as const) {
    await mint(token, key.publicKey(), amount, key);
    await sendOk(await client.deposit({ side, amount }));
  }
}
