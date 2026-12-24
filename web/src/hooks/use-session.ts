import { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { balanceOf, createAccount, mint, Side, TOKEN } from "../../../sdk/src/index.ts";
import { TOKENS } from "../lib/desks.ts";

/** The visitor, and the business on the other side, which the visitor can also play. */
export type Role = "you" | "other";
export type Holdings = Record<Side, bigint>;

const FUNDS = 100_000n * TOKEN;
const storageKey = (role: Role) => `midfix/${TOKENS.eur}/${role}`;

function loadKey(role: Role): Keypair | undefined {
  try {
    const secret = localStorage.getItem(storageKey(role));
    return secret ? Keypair.fromSecret(secret) : undefined;
  } catch {
    return undefined;
  }
}

async function openAccount(role: Role): Promise<Keypair> {
  const key = await createAccount();
  await mint(TOKENS.eur, key.publicKey(), FUNDS, key);
  await mint(TOKENS.usd, key.publicKey(), FUNDS, key);
  try {
    localStorage.setItem(storageKey(role), key.secret());
  } catch {
    // Private windows may refuse storage. The account then lasts until the page closes.
  }
  return key;
}

/** Test accounts that live in this browser, so nobody needs a wallet to try the desk. */
export function useSession() {
  const [you, setYou] = useState(() => loadKey("you"));
  const [holdings, setHoldings] = useState<Holdings>();
  const opening = useRef<Partial<Record<Role, Promise<Keypair>>>>({});

  const account = useCallback((role: Role): Promise<Keypair> => {
    const existing = opening.current[role];
    if (existing) return existing;
    const saved = loadKey(role);
    const key = saved ? Promise.resolve(saved) : openAccount(role);
    opening.current[role] = key;
    key.then(
      (opened) => role === "you" && setYou(opened),
      () => delete opening.current[role],
    );
    return key;
  }, []);

  // Reads the account that exists now, not the one from when an order began: the first order opens it.
  const refreshHoldings = useCallback(async () => {
    const key = await opening.current.you;
    if (!key) return;
    const id = key.publicKey();
    const [eur, usd] = await Promise.all([balanceOf(TOKENS.eur, id), balanceOf(TOKENS.usd, id)]);
    setHoldings({ [Side.Eur]: eur, [Side.Usd]: usd } as Holdings);
  }, []);

  useEffect(() => {
    if (you) void account("you");
    refreshHoldings().catch(() => setHoldings(undefined));
  }, [you, account, refreshHoldings]);

  return { you, holdings, account, refreshHoldings };
}

export type Session = ReturnType<typeof useSession>;
