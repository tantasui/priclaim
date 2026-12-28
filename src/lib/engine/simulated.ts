import { zeroAddress } from "viem";
import { ownerTag } from "../anoma/keys";
import { CHAINS, SYMBOLS } from "../chains";
import type { Asset, Balance, Engine } from "./types";
import type { UserKeyring } from "@anomaorg/anoma-app-sdk";

/**
 * Runs the whole product with real Anoma keys and links but no money: balances
 * live in this browser and nothing is sent onchain. It never invents
 * transaction hashes.
 */
const ASSETS: Asset[] = CHAINS.flatMap(chain =>
  SYMBOLS.map(symbol => ({
    chainId: chain.id,
    symbol,
    address: zeroAddress,
    decimals: chain.routeKey === "bsc" ? 18 : 6, // BNB Chain's USDC and USDT use 18 decimals
  })),
);

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const storageKey = (keyring: UserKeyring) => `priclaim:simulated:${ownerTag(keyring)}`;
const assetKey = (a: Asset) => `${a.chainId}:${a.symbol}`;

function read(keyring: UserKeyring): Record<string, string> {
  return JSON.parse(localStorage.getItem(storageKey(keyring)) ?? "{}");
}
function change(keyring: UserKeyring, asset: Asset, delta: bigint) {
  const all = read(keyring);
  const next = BigInt(all[assetKey(asset)] ?? "0") + delta;
  if (next < 0n) throw new Error("Not enough private balance for this payout.");
  localStorage.setItem(storageKey(keyring), JSON.stringify({ ...all, [assetKey(asset)]: next.toString() }));
}

const rescale = (value: bigint, from: number, to: number) =>
  to >= from ? value * 10n ** BigInt(to - from) : value / 10n ** BigInt(from - to);

export const simulatedEngine: Engine = {
  mode: "simulation",
  assets: async () => ASSETS,
  async balances(keyring): Promise<Balance[]> {
    const all = read(keyring);
    return ASSETS.map(a => ({ ...a, amount: BigInt(all[assetKey(a)] ?? "0") })).filter(b => b.amount > 0n);
  },
  async deposit({ keyring, asset, amount }, onStep) {
    onStep("proving");
    await pause(900);
    change(keyring, asset, amount);
  },
  async fund({ keyring, asset, payouts }, onStep) {
    const total = payouts.reduce((sum, p) => sum + p.amount, 0n);
    change(keyring, asset, -total);
    onStep("proving");
    await pause(1200);
  },
  payoutState: async () => undefined,
  async quote({ link, toChainId }) {
    const target = ASSETS.find(a => a.chainId === toChainId && a.symbol === link.symbol);
    if (!target) throw new Error("That token is not available on this chain.");
    const crossChain = toChainId !== link.chainId;
    const receive = rescale(BigInt(link.amount), link.decimals, target.decimals);
    return { receive, minimum: receive, symbol: target.symbol, decimals: target.decimals, seconds: crossChain ? 45 : 20 };
  },
  async claim({ link, toChainId }, onStep) {
    onStep("proving");
    await pause(1500);
    onStep("confirming");
    await pause(900);
    if (toChainId !== link.chainId) {
      onStep("delivering");
      await pause(1300);
    }
    return {};
  },
};
