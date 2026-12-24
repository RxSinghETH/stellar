// Test accounts that live in this browser, so nobody needs a wallet to try the desk.
import { Keypair } from "@stellar/stellar-sdk";
import deployment from "../../deployments/testnet.json";
import { ONE, Side, newAccount, open, send, type Token } from "./midfix.ts";

export { deployment };
export const FUNDS = 100_000n * ONE;
/** The visitor, and the business on the other side that the visitor can also play. */
export type Role = "you" | "other";
const slot = (role: Role) => `midfix.testnet.${deployment.desk}.${role}`;

export function savedAccount(role: Role): Keypair | undefined {
  try {
    const secret = localStorage.getItem(slot(role));
    return secret ? Keypair.fromSecret(secret) : undefined;
  } catch {
    return undefined;
  }
}

/** Creates an account with free test XLM and 100,000 of each test token. Takes about 15 seconds. */
export async function createAccount(role: Role, step: (text: string) => void): Promise<Keypair> {
  step("Creating a test account");
  const key = await newAccount();
  step("Adding test euros and dollars");
  for (const id of [deployment.eur, deployment.usd]) {
    await send(await (await open<Token>(id, key)).mint({ to: key.publicKey(), amount: FUNDS }));
  }
  try {
    localStorage.setItem(slot(role), key.secret());
  } catch {
    // Private windows may refuse storage. The account then lasts until the page closes.
  }
  return key;
}

export async function balances(id: string): Promise<Record<Side, bigint>> {
  const [eur, usd] = await Promise.all(
    [deployment.eur, deployment.usd].map(async (token) => (await (await readToken(token)).balance({ id })).result),
  );
  return { [Side.Eur]: eur, [Side.Usd]: usd } as Record<Side, bigint>;
}

const readers = new Map<string, ReturnType<typeof open<Token>>>();
function readToken(id: string) {
  if (!readers.has(id)) readers.set(id, open<Token>(id));
  return readers.get(id)!;
}
