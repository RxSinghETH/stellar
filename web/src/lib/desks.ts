import deployment from "../../../deployments/testnet.json";

export type DeskName = "practice" | "live";

export interface DeskInfo {
  name: DeskName;
  id: string;
  oracle: string;
  title: string;
  about: string;
}

export const DESKS: Record<DeskName, DeskInfo> = {
  practice: {
    name: "practice",
    id: deployment.practice.desk,
    oracle: deployment.practice.oracle,
    title: "Practice desk",
    about: "A batch every 90 seconds. This page copies Reflector's euro price to it.",
  },
  live: {
    name: "live",
    id: deployment.live.desk,
    oracle: deployment.live.oracle,
    title: "Reflector desk",
    about: "A batch every 5 minutes, at the price Reflector publishes on chain.",
  },
};

export const TOKENS = { eur: deployment.eur, usd: deployment.usd };
export const RESERVE = deployment.reserve;
export const isDeskName = (text: string): text is DeskName => text in DESKS;
export const REPOSITORY = "https://github.com/RxSinghETH/stellar";
