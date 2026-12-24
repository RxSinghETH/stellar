import { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  balanceOf,
  createAccount,
  isAddress,
  mint,
  openAddress,
  Side,
  type Signer,
  TOKEN,
  type Wallet,
} from "../../../sdk/src/index.ts";
import { TOKENS } from "../lib/desks.ts";
import { checkFreighter, connectFreighter, freighterWallet } from "../lib/freighter.ts";
import { forget, recall, remember } from "../lib/storage.ts";

/** The visitor's test account, and the business on the other side, which the visitor can also play. */
type Role = "you" | "other";
export type Holdings = Record<Side, bigint>;

const FUNDS = 100_000n * TOKEN;
const accountKey = (role: Role) => `midfix/${TOKENS.eur}/${role}`;
const WALLET_KEY = "midfix/freighter";

function loadKey(role: Role): Keypair | undefined {
  try {
    return Keypair.fromSecret(recall(accountKey(role)) ?? "");
  } catch {
    return undefined;
  }
}

function loadWallet(): Wallet | undefined {
  const address = recall(WALLET_KEY);
  return address && isAddress(address) ? freighterWallet(address) : undefined;
}

/** Fills the currencies this address has none of. */
async function addTestMoney(address: string, payer: Keypair, held?: Holdings) {
  if (!held?.[Side.Eur]) await mint(TOKENS.eur, address, FUNDS, payer);
  if (!held?.[Side.Usd]) await mint(TOKENS.usd, address, FUNDS, payer);
}

async function openAccount(role: Role): Promise<Keypair> {
  const key = await createAccount();
  await addTestMoney(key.publicKey(), key);
  remember(accountKey(role), key.secret());
  return key;
}

async function readHoldings(address: string): Promise<Holdings> {
  const [eur, usd] = await Promise.all([balanceOf(TOKENS.eur, address), balanceOf(TOKENS.usd, address)]);
  return { [Side.Eur]: eur, [Side.Usd]: usd } as Holdings;
}

/** Who the visitor is: test accounts that live in this browser, so nobody needs a wallet, or their own wallet. */
export function useSession() {
  const [wallet, setWallet] = useState(loadWallet);
  const [testAccount, setTestAccount] = useState(() => loadKey("you"));
  const [holdings, setHoldings] = useState<Holdings>();
  const opening = useRef<Partial<Record<Role, Promise<Keypair>>>>({});

  const openTestAccount = useCallback((role: Role): Promise<Keypair> => {
    const existing = opening.current[role];
    if (existing) return existing;
    const saved = loadKey(role);
    const key = saved ? Promise.resolve(saved) : openAccount(role);
    opening.current[role] = key;
    key.then(
      (opened) => role === "you" && setTestAccount(opened),
      () => delete opening.current[role],
    );
    return key;
  }, []);

  const you = (wallet ?? testAccount)?.publicKey();
  // An action can outlive the render it started in, so it asks here who the visitor is now.
  const current = useRef(you);
  current.current = you;
  const newestRead = useRef(0);

  const refreshHoldings = useCallback(async () => {
    const address = current.current;
    if (!address) return;
    const read = ++newestRead.current;
    const found = await readHoldings(address);
    if (read === newestRead.current && current.current === address) setHoldings(found);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another account has other holdings
  useEffect(() => {
    setHoldings(undefined);
    refreshHoldings().catch(() => {});
  }, [you, refreshHoldings]);

  /** The visitor's own account. Opens a test account if there is none. */
  const visitor = useCallback(async (): Promise<Signer> => {
    if (!wallet) return openTestAccount("you");
    await checkFreighter();
    return wallet;
  }, [wallet, openTestAccount]);
  const other = useCallback(() => openTestAccount("other"), [openTestAccount]);
  /** Takes the steps that anybody may take, so a wallet is only asked about the visitor's own money. */
  const helper = useCallback(() => openTestAccount(wallet ? "other" : "you"), [wallet, openTestAccount]);

  const connectWallet = useCallback(
    async (say: (step: string) => void) => {
      say("Asking Freighter");
      const connected = await connectFreighter();
      const address = connected.publicKey();
      say("Checking your test money");
      await openAddress(address);
      const held = await readHoldings(address);
      if (held[Side.Eur] === 0n || held[Side.Usd] === 0n) {
        say("Adding test money");
        await addTestMoney(address, await other(), held);
      }
      remember(WALLET_KEY, address);
      setWallet(connected);
    },
    [other],
  );
  const disconnectWallet = useCallback(() => {
    forget(WALLET_KEY);
    setWallet(undefined);
  }, []);

  return {
    you,
    usesWallet: wallet !== undefined,
    holdings,
    visitor,
    other,
    helper,
    refreshHoldings,
    connectWallet,
    disconnectWallet,
  };
}

export type Session = ReturnType<typeof useSession>;
