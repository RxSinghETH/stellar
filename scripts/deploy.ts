// Deploys the public testnet desk: npm run deploy
// Writes the addresses to deployments/testnet.json and the test keys to deployments/keys.local.json (not in git).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { D, ONE, Side, deploy, newAccount, open, send, server, upload, type Desk, type Token } from "../web/src/midfix.ts";

const KEYS = "deployments/keys.local.json";
/** Reflector's fiat price feed on testnet. */
const REFLECTOR = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const RESERVE = 5_000_000n * ONE;

async function reserveKey(): Promise<Keypair> {
  if (existsSync(KEYS)) return Keypair.fromSecret(JSON.parse(readFileSync(KEYS, "utf8")).reserve);
  const key = await newAccount();
  writeFileSync(KEYS, JSON.stringify({ reserve: key.secret() }, null, 2), { mode: 0o600 });
  return key;
}

const key = await reserveKey();
const wasm = (name: string) => readFileSync(`contracts/target/wasm32v1-none/release/${name}.wasm`);
const hashes: Record<string, string> = {};
for (const name of ["midfix", "mock_oracle", "test_token"]) {
  hashes[name] = await upload(wasm(name), key);
  console.log("uploaded", name, hashes[name]);
}

const eur = await deploy(hashes.test_token, { name: "Midfix test euro", symbol: "tEURC" }, key);
const usd = await deploy(hashes.test_token, { name: "Midfix test dollar", symbol: "tUSDC" }, key);
const config = {
  eur: eur.id, usd: usd.id, oracle: REFLECTOR, feed: "EUR", reserve: key.publicKey(),
  spread_ppm: 2_000, standby_ppm: 200, period: 300n, lead: 60n, grace: 900n, auction_secs: 60n,
  max_move_ppm: 20_000, max_orders: 32, min_want: 100n * ONE,
};
const desk = await deploy(hashes.midfix, { config }, key);
console.log("desk", desk.id);

const client = await open<Desk>(desk.id, key);
const txs: Record<string, string> = { deploy: desk.hash };
for (const [side, token] of [[Side.Eur, eur.id], [Side.Usd, usd.id]] as const) {
  const t = await open<Token>(token, key);
  for (let minted = 0n; minted < RESERVE; minted += 1_000_000n * ONE) {
    await send(await t.mint({ to: key.publicKey(), amount: 1_000_000n * ONE }));
  }
  const { result, hash } = await send(await client.deposit({ side, amount: RESERVE }));
  result.unwrap();
  txs[side === Side.Eur ? "deposit_eur" : "deposit_usd"] = hash;
}
const q = (await client.quote({ side: Side.Eur, want: 1_000n * ONE })).result.unwrap();
console.log("live euro price", Number(q.price) / Number(D));

writeFileSync("deployments/testnet.json", JSON.stringify({
  network: "testnet", desk: desk.id, eur: eur.id, usd: usd.id, oracle: REFLECTOR, reserve: key.publicKey(),
  wasm: hashes, transactions: txs, ledger: (await server.getLatestLedger()).sequence,
}, null, 2) + "\n");
console.log("wrote deployments/testnet.json");
