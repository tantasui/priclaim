import { decryptJson, encryptJson, type UserKeyring } from "@anomaorg/anoma-app-sdk";
import { ownerTag } from "./anoma/keys";
import { engine } from "./engine";
import type { Asset, OnStep } from "./engine/types";
import { claimHash, claimToken, newId, newSeed, type ClaimLink } from "./link";
import type { Status } from "./server/store";

type Details = { link: ClaimLink; label: string };
export type Payout = Details & { id: string; status: Status; createdAt: string; claimedAt: string | null };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? "Priclaim's status server did not respond. Try again.");
  return result as T;
}

export const setStatus = (link: ClaimLink, status: "pending" | "claimed") =>
  api(`/api/payouts/${link.id}`, { method: "PATCH", body: JSON.stringify({ status, token: claimToken(link.seed) }) });

export const getStatus = async (id: string) => (await api<{ status: Status }>(`/api/payouts/${id}`)).status;

export async function createPayouts(
  keyring: UserKeyring, asset: Asset, rows: { amount: bigint; label: string; note: string }[], onStep: OnStep,
): Promise<ClaimLink[]> {
  const total = rows.reduce((sum, r) => sum + r.amount, 0n);
  const held = (await engine.balances(keyring)).find(b => b.chainId === asset.chainId && b.symbol === asset.symbol);
  if ((held?.amount ?? 0n) < total) throw new Error("Not enough private balance for this payout. Add funds first.");
  const details: Details[] = rows.map(row => ({
    label: row.label,
    link: {
      v: 1, id: newId(), seed: newSeed(), chainId: asset.chainId, symbol: asset.symbol, decimals: asset.decimals,
      amount: row.amount.toString(), ...(row.note ? { note: row.note } : {}),
    },
  }));
  // Save the encrypted links before any money moves, so a crash can never strand it.
  const payouts = await Promise.all(
    details.map(async d => ({
      id: d.link.id,
      claimHash: claimHash(claimToken(d.link.seed)),
      blob: await encryptJson(keyring.storageKey, d),
    })),
  );
  await api("/api/payouts", { method: "POST", body: JSON.stringify({ ownerTag: ownerTag(keyring), payouts }) });
  await engine.fund({ keyring, asset, payouts: details.map(d => ({ seed: d.link.seed, amount: BigInt(d.link.amount) })) }, onStep);
  // If this fails the money is still safe: listPayouts repairs the status later.
  await Promise.allSettled(details.map(d => setStatus(d.link, "pending")));
  return details.map(d => d.link);
}

export async function listPayouts(keyring: UserKeyring): Promise<Payout[]> {
  const { payouts } = await api<{ payouts: { id: string; status: Status; blob: string; createdAt: string; claimedAt: string | null }[] }>(
    "/api/payouts", { headers: { "x-owner-tag": ownerTag(keyring) }, cache: "no-store" },
  );
  const read = await Promise.all(
    payouts.map(async ({ blob, ...rest }) => ({ ...rest, ...(await decryptJson<Details>(keyring.storageKey, blob as `0x${string}`, (_, v) => v)) })),
  );
  return Promise.all(read.map(reconcile));
}

/** AnomaPay is the source of truth. The status server can lag if someone closed a tab early. */
async function reconcile(payout: Payout): Promise<Payout> {
  if (payout.status === "claimed") return payout;
  const actual = await engine.payoutState(payout.link).catch(() => undefined);
  const status = actual === "spent" ? "claimed" : actual === "funded" ? "pending" : payout.status;
  if (status !== payout.status) await setStatus(payout.link, status as "pending" | "claimed").catch(() => undefined);
  return { ...payout, status };
}
