import { z } from "zod";
import { claimHash } from "@/lib/link";
import { store, type Status } from "@/lib/server/store";
import type { Hex } from "viem";

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const record = await store().get((await params).id);
  if (!record) return Response.json({ error: "Payout not found" }, { status: 404 });
  return Response.json({ status: record.status });
}

const body = z.object({
  status: z.enum(["pending", "claimed"]),
  token: z.string().regex(/^0x[0-9a-f]{64}$/),
});

/** Whoever holds the link (business or recipient) can move the status forward, never back. */
export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid update" }, { status: 400 });
  const record = await store().get(id);
  if (!record) return Response.json({ error: "Payout not found" }, { status: 404 });
  if (claimHash(parsed.data.token as Hex) !== record.claim_hash)
    return Response.json({ error: "Wrong claim link" }, { status: 403 });
  const from: Status[] = parsed.data.status === "claimed" ? ["preparing", "pending"] : ["preparing"];
  if (!(await store().transition(id, from, parsed.data.status)))
    return Response.json({ error: "This payout has already been claimed" }, { status: 409 });
  return Response.json({ status: parsed.data.status });
}
