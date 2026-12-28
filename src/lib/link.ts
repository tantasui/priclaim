import { bytesToHex, concat, hexToBytes, sha256, stringToBytes, type Hex } from "viem";
import { z } from "zod";

/**
 * Everything a recipient needs, carried in the URL fragment. Browsers do not
 * send fragments to servers, so Priclaim's server never sees the secret,
 * amount or note. Anyone who has the full link can claim the money.
 */
const schema = z.object({
  v: z.literal(1),
  id: z.string().regex(/^[0-9a-f]{32}$/),
  seed: z.string().regex(/^0x[0-9a-f]{64}$/),
  chainId: z.number().int().positive(),
  symbol: z.string().min(1).max(12),
  decimals: z.number().int().min(0).max(36),
  amount: z.string().regex(/^[1-9]\d{0,60}$/),
  note: z.string().max(280).optional(),
});

export type ClaimLink = Omit<z.infer<typeof schema>, "seed"> & { seed: Hex };

const toBase64Url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, b => String.fromCharCode(b)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

export const encodeLink = (link: ClaimLink): string =>
  toBase64Url(new TextEncoder().encode(JSON.stringify(link)));

export function decodeLink(fragment: string): ClaimLink | undefined {
  try {
    const json = new TextDecoder().decode(fromBase64Url(fragment.replace(/^#/, "")));
    return schema.parse(JSON.parse(json)) as ClaimLink;
  } catch {
    return undefined;
  }
}

export const linkUrl = (origin: string, link: ClaimLink) => `${origin}/claim#${encodeLink(link)}`;

export const newSeed = (): Hex => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
export const newId = (): string => bytesToHex(crypto.getRandomValues(new Uint8Array(16))).slice(2);

/** Proves to the status server that the caller holds the link, without revealing the seed. */
export const claimToken = (seed: Hex): Hex =>
  sha256(concat([stringToBytes("priclaim:claim-token:v1"), hexToBytes(seed)]));
export const claimHash = (token: Hex): Hex => sha256(token);
