import { z } from "zod";
import { MAX_BATCH } from "@/lib/csv";
import { store } from "@/lib/server/store";

const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
const body = z.object({
  ownerTag: hash,
  payouts: z
    .array(z.object({ id: z.string().regex(/^[0-9a-f]{32}$/), claimHash: hash, blob: z.string().min(1).max(8000) }))
    .min(1)
    .max(MAX_BATCH),
});

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid payout" }, { status: 400 });
  const created_at = new Date().toISOString();
  await store().insert(
    parsed.data.payouts.map(p => ({
      id: p.id,
      owner_tag: parsed.data.ownerTag,
      claim_hash: p.claimHash,
      status: "preparing" as const,
      blob: p.blob,
      created_at,
      claimed_at: null,
    })),
  );
  return Response.json({ ok: true }, { status: 201 });
}

/** The owner tag is derived from the business's private key, so only they can list. */
export async function GET(request: Request) {
  const tag = hash.safeParse(request.headers.get("x-owner-tag"));
  if (!tag.success) return Response.json({ error: "Missing owner" }, { status: 400 });
  const records = await store().list(tag.data);
  return Response.json({
    payouts: records.map(r => ({
      id: r.id, status: r.status, blob: r.blob, createdAt: r.created_at, claimedAt: r.claimed_at,
    })),
  });
}
