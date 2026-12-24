// Deploys to testnet and writes deployments/testnet.json.
//   npm run deploy               new tokens, a new live desk and a new practice desk
//   npm run deploy -- practice   only a new practice desk
import { readFileSync } from "node:fs";
import { deployContract, TOKEN, uploadWasm } from "../sdk/src/index.ts";
import {
  type Deployment,
  deskConfig,
  fundReserve,
  readDeployment,
  reserveKey,
  saveDeployment,
} from "./lib/deployment.ts";

/** Reflector's fiat price feed on testnet. */
const REFLECTOR = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const RESERVE = 5_000_000n * TOKEN;
const LIVE = { period: 300, lead: 60, grace: 900, auction: 60 };
const PRACTICE = { period: 90, lead: 10, grace: 180, auction: 20 };

const key = await reserveKey();
const reserve = key.publicKey();

async function upload(name: string): Promise<string> {
  const file = new URL(`../contracts/target/wasm32v1-none/release/${name}.wasm`, import.meta.url);
  return uploadWasm(readFileSync(file), key);
}

async function deployPractice(tokens: { eur: string; usd: string }, wasm: Deployment["wasm"]) {
  const oracle = await deployContract(wasm.mock_oracle, { resolution: PRACTICE.period }, key);
  const config = deskConfig({ ...tokens, oracle: oracle.id, reserve }, PRACTICE);
  const desk = await deployContract(wasm.midfix, { config }, key);
  await fundReserve(desk.id, tokens, RESERVE, key);
  return { desk: desk.id, oracle: oracle.id };
}

async function deployEverything(): Promise<Deployment> {
  const wasm = {
    midfix: await upload("midfix"),
    mock_oracle: await upload("mock_oracle"),
    test_token: await upload("test_token"),
  };
  const eur = await deployContract(wasm.test_token, { name: "Midfix test euro", symbol: "tEURC" }, key);
  const usd = await deployContract(wasm.test_token, { name: "Midfix test dollar", symbol: "tUSDC" }, key);
  const tokens = { eur: eur.id, usd: usd.id };
  const config = deskConfig({ ...tokens, oracle: REFLECTOR, reserve }, LIVE);
  const live = await deployContract(wasm.midfix, { config }, key);
  await fundReserve(live.id, tokens, RESERVE, key);
  const practice = await deployPractice(tokens, wasm);
  return { network: "testnet", ...tokens, reserve, live: { desk: live.id, oracle: REFLECTOR }, practice, wasm };
}

if (process.argv[2] === "practice") {
  const deployment = readDeployment();
  saveDeployment({ ...deployment, practice: await deployPractice(deployment, deployment.wasm) });
} else {
  saveDeployment(await deployEverything());
}
console.log(readDeployment());
