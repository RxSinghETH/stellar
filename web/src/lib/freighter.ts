// Freighter is the Stellar Development Foundation's browser wallet. It keeps the key and asks before it signs.
import { PASSPHRASE, type Wallet } from "../../../sdk/src/index.ts";

/** Loaded when somebody first uses a wallet, so nobody else downloads it. */
const load = () => import("@stellar/freighter-api");

async function requireFreighter() {
  const { isConnected } = await load();
  if ((await isConnected()).isConnected) return;
  throw new Error("Freighter did not answer. Install it from freighter.app, or use the test account.");
}

async function requireTestnet() {
  const { getNetwork } = await load();
  const { networkPassphrase, error } = await getNetwork();
  if (error) throw new Error(error.message);
  if (!networkPassphrase) throw new Error("Freighter does not share its network. Unlock it, then try again.");
  if (networkPassphrase !== PASSPHRASE) throw new Error("Freighter is on another network. Switch it to Test Net.");
}

/** Makes sure a wallet that was connected earlier can still sign, before anything else happens. */
export async function checkFreighter() {
  await requireFreighter();
  await requireTestnet();
}

/** The Freighter account at `address`, which the person has already shared with this page. */
export function freighterWallet(address: string): Wallet {
  return {
    publicKey: () => address,
    async signTransaction(xdr) {
      await checkFreighter();
      const { signTransaction } = await load();
      const signed = await signTransaction(xdr, { address, networkPassphrase: PASSPHRASE });
      if (!signed.error && signed.signerAddress !== address) {
        throw new Error(
          "Freighter signed with another account. Switch it back, or disconnect and connect the new one.",
        );
      }
      return signed;
    },
  };
}

/** Asks Freighter for the person's account. */
export async function connectFreighter(): Promise<Wallet> {
  await requireFreighter();
  const { requestAccess } = await load();
  const { address, error } = await requestAccess();
  if (error) throw new Error(error.message);
  if (!address) throw new Error("Freighter did not share an account. Unlock it, then try again.");
  await requireTestnet();
  return freighterWallet(address);
}
