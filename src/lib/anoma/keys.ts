import { createUserKeyringFromIkm, type UserKeyring } from "@anomaorg/anoma-app-sdk";
import { concat, hexToBytes, sha256, stringToBytes, type Address, type Hex } from "viem";

/** Changing this text changes every business's private balance. Never edit it after launch. */
export const unlockMessage = (address: Address) =>
  `Unlock my Priclaim private balance.\n\nWallet: ${address}\n\nOnly sign this on Priclaim. Anyone with this signature can spend the balance.`;

export function businessKeyring(signature: Hex): UserKeyring {
  const bytes = hexToBytes(signature);
  if (bytes.length !== 65) throw new Error("Smart contract wallets are not supported yet. Use a standard wallet.");
  // The recovery byte is encoded differently across wallets, so leave it out.
  return createUserKeyringFromIkm(new Uint8Array(bytes.slice(0, 64)), "priclaim:business:v1");
}

/** Each payout gets its own one-time private account, controlled by the secret in its link. */
export const payoutKeyring = (seed: Hex): UserKeyring =>
  createUserKeyringFromIkm(new Uint8Array(hexToBytes(seed)), "priclaim:payout:v1");

export const ownerTag = (keyring: UserKeyring): Hex =>
  sha256(concat([stringToBytes("priclaim:owner:v1"), keyring.storageKey]));
