// What does it really cost to convert on Stellar mainnet right now? Read-only: node scripts/compare.ts
// Compares every venue with the euro price Reflector publishes on mainnet at the same moment.
import { Account, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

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
  const asset = xdr.ScVal.scvVec([nativeToScVal("Other", { type: "symbol" }), nativeToScVal("EUR", { type: "symbol" })]);
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: Networks.PUBLIC })
    .addOperation(feed.call("lastprice", asset)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("no price from Reflector");
  return Number(scValToNative(sim.result.retval).price) / 1e14;
}

/** The best single path over the classic order books and pools. */
async function classic(from: Code, to: Code, amount: number): Promise<number> {
  const q = new URLSearchParams({
    source_asset_type: "credit_alphanum4", source_asset_code: from, source_asset_issuer: issuer[from],
    source_amount: String(amount), destination_assets: `${to}:${issuer[to]}`,
  });
  const r = await (await fetch(`https://horizon.stellar.org/paths/strict-send?${q}`)).json();
  return Math.max(0, ...r._embedded.records.map((x: { destination_amount: string }) => Number(x.destination_amount)));
}

/** Aquarius's own router over its Soroban pools. */
async function aquarius(from: Code, to: Code, amount: number): Promise<number> {
  const r = await (await fetch("https://amm-api.aqua.network/api/external/v1/find-path/", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token_in_address: CONTRACT[from], token_out_address: CONTRACT[to], amount: String(amount * 1e7) }),
  })).json();
  return r.success ? Number(r.amount) / 1e7 : NaN;
}

const price = await eurPrice();
console.log(`${new Date().toISOString().slice(0, 16)} UTC. Published price: 1 euro = ${price.toFixed(5)} dollars.`);
console.log("Cost against that price. Negative means better than the published price.\n");
const show = (x: number) => (Number.isNaN(x) ? "no route" : `${x.toFixed(2)}%`).padStart(10);
console.log("                      Classic  Aquarius   Midfix, no match / half / all");
for (const [from, to] of [["USDC", "EURC"], ["EURC", "USDC"]] as const) {
  const fair = (n: number) => (from === "USDC" ? n / price : n * price);
  for (const n of [1_000, 10_000, 50_000, 100_000, 250_000]) {
    const [a, b] = await Promise.all([classic(from, to, n), aquarius(from, to, n)]);
    const loss = (got: number) => (1 - got / fair(n)) * 100;
    console.log(`${n.toLocaleString("en").padStart(8)} ${from} > ${to}`, show(loss(a)), show(loss(b)), "         0.22% / 0.12% / 0.02%");
  }
}
