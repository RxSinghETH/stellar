import { Networks, rpc } from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);

export const explorerLink = (kind: "tx" | "contract" | "account", id: string) =>
  `https://stellar.expert/explorer/testnet/${kind}/${id}`;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** The time in whole seconds, like the ledger's. */
export const unixTime = () => Math.floor(Date.now() / 1000);
