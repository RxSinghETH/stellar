import { Address, Keypair } from "@stellar/stellar-sdk";
import { connect, reader, type TestToken } from "./client.ts";
import { FRIENDBOT_URL, server, sleep } from "./network.ts";
import { TOKEN } from "./pricing.ts";
import { send } from "./transactions.ts";

/** The most the test token mints in one call. */
const MINT_LIMIT = 1_000_000n * TOKEN;

/** Opens `address` on testnet with free test XLM for fees. */
async function askFaucet(address: string) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const response = await fetch(`${FRIENDBOT_URL}/?addr=${address}`).catch(() => undefined);
    if (response?.ok) return;
    await sleep(2000 * attempt);
  }
  throw new Error("The testnet faucet did not answer. Try again in a minute.");
}

/** Creates a testnet account that can pay fees. */
export async function createAccount(): Promise<Keypair> {
  const key = Keypair.random();
  await askFaucet(key.publicKey());
  return key;
}

/** Makes sure an address somebody else made exists on testnet. */
export async function openAddress(address: string) {
  const exists = await server.getAccount(address).then(
    () => true,
    (reason) => {
      if (/not found/i.test(String(reason))) return false;
      throw reason;
    },
  );
  if (!exists) await askFaucet(address);
}

export async function mint(token: string, to: string, amount: bigint, payer: Keypair) {
  const client = await connect<TestToken>(token, payer);
  for (let left = amount; left > 0n; left -= MINT_LIMIT) {
    await send(await client.mint({ to, amount: left < MINT_LIMIT ? left : MINT_LIMIT }));
  }
}

export async function balanceOf(token: string, id: string): Promise<bigint> {
  return (await (await reader<TestToken>(token)).balance({ id })).result;
}

export function isAddress(text: string): boolean {
  try {
    return Boolean(Address.fromString(text));
  } catch {
    return false;
  }
}
