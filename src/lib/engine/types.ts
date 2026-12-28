import type { UserKeyring } from "@anomaorg/anoma-app-sdk";
import type { Address, Hex } from "viem";
import type { ClaimLink } from "../link";

export type Asset = { chainId: number; symbol: string; address: Address; decimals: number };
export type Balance = Asset & { amount: bigint };

export type Step = "signing" | "proving" | "confirming" | "delivering";
export type OnStep = (step: Step) => void;

export type Funding = { seed: Hex; amount: bigint };

export type ClaimQuote = {
  /** What the recipient is expected to get, in the destination token. */
  receive: bigint;
  /** The least a cross-chain delivery may pay out before it is refunded instead. */
  minimum: bigint;
  symbol: string;
  decimals: number;
  seconds: number;
};

/** Saved in the recipient's browser so closing the tab mid-claim loses nothing. */
export type ClaimProgress = { address: Address; toChainId: number; requestId?: string; depositAddress?: Address };
export type ClaimResult = { withdrawTx?: Hex; deliveryTx?: Hex };

export type ClaimRequest = { link: ClaimLink; address: Address; toChainId: number };

export interface Engine {
  mode: "simulation" | "live";
  /** Tokens a business can pay from. */
  assets(): Promise<Asset[]>;
  balances(keyring: UserKeyring): Promise<Balance[]>;
  /** Moves tokens from the connected wallet into the private balance. */
  deposit(input: { keyring: UserKeyring; wallet: Address; asset: Asset; amount: bigint }, onStep: OnStep): Promise<void>;
  /** Privately funds one or more payouts in a single transaction. */
  fund(input: { keyring: UserKeyring; asset: Asset; payouts: Funding[] }, onStep: OnStep): Promise<void>;
  /** What AnomaPay itself says about a payout, or undefined when only the status server knows. */
  payoutState(link: ClaimLink): Promise<"unfunded" | "funded" | "spent" | undefined>;
  quote(request: ClaimRequest): Promise<ClaimQuote>;
  claim(
    request: ClaimRequest & { progress?: ClaimProgress; save: (p: ClaimProgress) => void },
    onStep: OnStep,
  ): Promise<ClaimResult>;
}

/** The transaction definitely did not go through, so it is safe to start again. */
export class TransactionFailed extends Error {}
