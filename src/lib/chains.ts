import { arbitrum, base, bsc } from "wagmi/chains";

export type ChainInfo = {
  id: number;
  name: string;
  /** Chain name used by the NEAR Intents 1Click API. */
  routeKey: string;
  explorer: string;
};

export const CHAINS: ChainInfo[] = [
  { id: bsc.id, name: "BNB Chain", routeKey: "bsc", explorer: "https://bscscan.com" },
  { id: base.id, name: "Base", routeKey: "base", explorer: "https://basescan.org" },
  { id: arbitrum.id, name: "Arbitrum", routeKey: "arb", explorer: "https://arbiscan.io" },
];

export const SYMBOLS = ["USDC", "USDT"];

export function chainInfo(id: number): ChainInfo {
  const found = CHAINS.find(c => c.id === id);
  if (!found) throw new Error(`Unsupported chain ${id}`);
  return found;
}

export const txUrl = (chainId: number, hash: string) =>
  `${chainInfo(chainId).explorer}/tx/${hash}`;
