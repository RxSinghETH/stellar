// What does it cost to convert on Stellar mainnet right now? Read-only.
//   node scripts/compare.ts          prints it
//   node scripts/compare.ts --save   also writes docs/evidence/costs.json, which the README and the web page show
// Compares each venue with the euro price Reflector publishes on mainnet at the same moment.
import { writeFileSync } from "node:fs";
import {
  Account,
  Contract,
  Keypair,
  Networks,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const EURC = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const CONTRACT = {
  USDC: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  EURC: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
};
type Code = keyof typeof CONTRACT;
const issuer = { USDC, EURC };

async function eurPrice(): Promise<number> {
  const server = new rpc.Server("https://mainnet.sorobanrpc.com");
  const feed = new Contract("CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC");
  const asset = xdr.ScVal.scvVec([
    nativeToScVal("Other", { type: "symbol" }),
    nativeToScVal("EUR", { type: "symbol" }),
  ]);
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), {
    fee: "100",
    networkPassphrase: Networks.PUBLIC,
  })
    .addOperation(feed.call("lastprice", asset))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("no price from Reflector");
  return Number(scValToNative(sim.result.retval).price) / 1e14;
}

/** The best single path over the classic order books and pools. */
async function classic(from: Code, to: Code, amount: number): Promise<number> {
  const q = new URLSearchParams({
    source_asset_type: "credit_alphanum4",
    source_asset_code: from,
    source_asset_issuer: issuer[from],
    source_amount: String(amount),
    destination_assets: `${to}:${issuer[to]}`,
  });
  const r = await (await fetch(`https://horizon.stellar.org/paths/strict-send?${q}`)).json();
  return Math.max(0, ...r._embedded.records.map((x: { destination_amount: string }) => Number(x.destination_amount)));
}

/** Aquarius's own router over its Soroban pools. */
async function aquarius(from: Code, to: Code, amount: number): Promise<number> {
  const r = await (
    await fetch("https://amm-api.aqua.network/api/external/v1/find-path/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token_in_address: CONTRACT[from],
        token_out_address: CONTRACT[to],
        amount: String(amount * 1e7),
      }),
    })
  ).json();
  return r.success ? Number(r.amount) / 1e7 : NaN;
}

const AMOUNTS = [1_000, 10_000, 50_000, 100_000, 250_000];

const published = await eurPrice();
/** How much worse than the published price, in percent. Negative is better. */
const lossOf = (from: Code, amount: number, got: number) => {
  const fair = from === "USDC" ? amount / published : amount * published;
  return Number(((1 - got / fair) * 100).toFixed(2));
};

const quotes = [];
for (const [from, to] of [
  ["USDC", "EURC"],
  ["EURC", "USDC"],
] as const) {
  for (const amount of AMOUNTS) {
    const [book, pools] = await Promise.all([classic(from, to, amount), aquarius(from, to, amount)]);
    quotes.push({ from, to, amount, classic: lossOf(from, amount, book), aquarius: lossOf(from, amount, pools) });
  }
}

const measured = { measuredAt: new Date().toISOString(), eurUsd: published, quotes };
console.log(`${measured.measuredAt}. Published price: 1 euro = ${published.toFixed(5)} dollars.`);
console.log("Loss against that price in percent. Negative is better than the published price.");
console.table(quotes);
if (process.argv.includes("--save")) {
  writeFileSync(new URL("../docs/evidence/costs.json", import.meta.url), `${JSON.stringify(measured, null, 2)}\n`);
  console.log("Saved to docs/evidence/costs.json");
}
