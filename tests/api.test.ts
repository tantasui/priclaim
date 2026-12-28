import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { GET as list, POST } from "@/app/api/payouts/route";
import { GET, PATCH } from "@/app/api/payouts/[id]/route";
import { claimHash, claimToken, newId, newSeed } from "@/lib/link";
import { FileStore, type Store } from "@/lib/server/store";

const ownerTag = newSeed();
const seed = newSeed();
let id: string;
const at = (value: string) => ({ params: Promise.resolve({ id: value }) });
const json = (method: string, body: unknown) => new Request("http://test/", { method, body: JSON.stringify(body) });
const patch = (status: string, from = seed) => PATCH(json("PATCH", { status, token: claimToken(from) }), at(id));

beforeEach(async () => {
  (globalThis as { priclaimStore?: Store }).priclaimStore = new FileStore(path.join(await mkdtemp(path.join(tmpdir(), "priclaim-")), "p.json"));
  id = newId();
  const created = await POST(json("POST", { ownerTag, payouts: [{ id, claimHash: claimHash(claimToken(seed)), blob: "0xencrypted" }] }));
  expect(created.status).toBe(201);
});

it("moves preparing → pending → claimed", async () => {
  expect(await (await GET(new Request("http://test/"), at(id))).json()).toEqual({ status: "preparing" });
  expect((await patch("pending")).status).toBe(200);
  expect((await patch("claimed")).status).toBe(200);
  expect((await patch("pending")).status).toBe(409);
});
it("lets only one of many simultaneous claims win", async () => {
  await patch("pending");
  const codes = await Promise.all(Array.from({ length: 8 }, async () => (await patch("claimed")).status));
  expect(codes.filter(c => c === 200)).toHaveLength(1);
  expect(codes.filter(c => c === 409)).toHaveLength(7);
});
it("rejects a claim without the link's secret", async () => expect((await patch("claimed", newSeed())).status).toBe(403));
it("lists only the owner's payouts and never exposes the claim hash", async () => {
  const get = async (tag: string) => (await (await list(new Request("http://test/", { headers: { "x-owner-tag": tag } }))).json()).payouts;
  expect(await get(newSeed())).toEqual([]);
  const mine = await get(ownerTag);
  expect(mine).toHaveLength(1);
  expect(mine[0]).not.toHaveProperty("claim_hash");
});
