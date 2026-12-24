import { Side } from "../../../../sdk/src/index.ts";
import type { Session } from "../../hooks/use-session.ts";
import { received, shortAddress } from "../../lib/format.ts";

interface Props {
  session: Session;
  /** True while an order or a batch still needs this account. */
  locked: boolean;
  onConnect: () => void;
}

function describe({ you, holdings }: Session): string {
  if (holdings) return `Holds ${received(holdings[Side.Eur], Side.Eur)} and ${received(holdings[Side.Usd], Side.Usd)}`;
  return you ? "Reading the balance" : "It opens with your first order, filled with test money.";
}

/** Which account pays, and the way to change it. */
export function AccountRow({ session, locked, onConnect }: Props) {
  const { you, usesWallet, disconnectWallet } = session;
  return (
    <div className="account-row">
      <p>
        <span>Paying from</span>
        <b>{usesWallet && you ? `Freighter ${shortAddress(you)}` : "Test account"}</b>
      </p>
      <button
        type="button"
        className="button"
        disabled={locked}
        title={locked ? "You can change accounts when this is finished" : undefined}
        onClick={usesWallet ? disconnectWallet : onConnect}
      >
        {usesWallet ? "Disconnect" : "Connect Freighter"}
      </button>
      <p className="holdings">{describe(session)}</p>
    </div>
  );
}
