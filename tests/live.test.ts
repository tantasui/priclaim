/**
 * Runs the live engine with the real Anoma SDK and WASM against a stand-in for
 * AnomaPay's HTTP services. It checks what we build and the order we act in. It
 * cannot prove that the real services accept it.
 */
import { NullifierKey, PublicKey, Resource } from "@anomaorg/arm-bindings";
import * as sdk from "@anomaorg/anoma-app-sdk";
import { bytesToHex, type Address, type Hex } from "viem";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AnomaApi } from "@/lib/anoma/api";
import { businessKeyring, payoutKeyring } from "@/lib/anoma/keys";
import { LiveEngine } from "@/lib/engine/live";
import type { ClaimProgress } from "@/lib/engine/types";
import { newId, newSeed, type ClaimLink } from "@/lib/link";

const notes = vi.hoisted(() => ({ byBlob: new Map<string, unknown>() }));
// Encryption happens inside AnomaPay's backend, so decrypting is the one SDK call we stand in for.
vi.mock("@anomaorg/anoma-app-sdk", async original => ({
  ...(await original<typeof sdk>()),
  deserializeResourcesPayload: async (_: unknown, list: { payload: string }[]) => list.map(i => notes.byBlob.get(i.payload)),
}));

const wallet = vi.hoisted(() => ({ allowance: 0n, balance: 5_000n, approvals: [] as unknown[][], signed: [] as any[] }));
vi.mock("wagmi/actions", () => ({
  switchChain: async () => {},
  readContract: async (_: unknown, call: { functionName: string }) => (call.functionName === "balanceOf" ? wallet.balance : wallet.allowance),
  waitForTransactionReceipt: async () => ({ status: "success" }),
  getWalletClient: async () => ({
    writeContract: async (call: { args: unknown[] }) => { wallet.approvals.push(call.args); return "0xa1"; },
    signTypedData: async (data: unknown) => { wallet.signed.push(data); return `0x${"11".repeat(65)}`; },
  }),
}));

const FORWARDER = `0x${"22".repeat(20)}` as Address;
const TOKEN = `0x${"33".repeat(20)}` as Address;
const DEPOSIT = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" as Address;
const RECIPIENT = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359" as Address;
const FEE = 100n;

let feeKeys: sdk.UserPublicKeys;
let owned: Map<Hex, { blob: string; tag: string }[]>;
let sent: { resources: Record<string, any>[] }[];
let routes: Record<string, any>[];
let spent: string[];
let outcome: "completed" | "failed";

const base64 = (hex: string) => Buffer.from(hex.replace(/^0x/, ""), "hex").toString("base64");
const created = (tx: (typeof sent)[number]) => tx.resources.flatMap(r => (r.created ? [r.created] : []));

function giveNote(keyring: sdk.UserKeyring, quantity: bigint) {
  const nk = new NullifierKey(keyring.nullifierKeyPair.nk);
  const template = builder.client.createTransferResource({
    forwarderAddress: FORWARDER, token: TOKEN, quantity, receiverPublicKeys: sdk.getUserPublicKeysFromKeyring(keyring),
  });
  const resource = Resource.decode(template.encode());
  const blob = `0x${(notes.byBlob.size + 1).toString(16)}`;
  notes.byBlob.set(blob, {
    resource, encoded: resource.encode(), forwarder: FORWARDER, erc20TokenAddress: TOKEN, transactionHash: "AB", transactionTimestamp: 0, chainId: 56,
  });
  const key = bytesToHex(keyring.discoveryKeyPair.privateKey);
  owned.set(key, [...(owned.get(key) ?? []), { blob, tag: resource.nullifier(nk).toHex() }]);
}

let builder: sdk.TransferBuilder;
beforeAll(async () => {
  builder = await sdk.TransferBuilder.init("ab".repeat(32));
  feeKeys = sdk.getUserPublicKeysFromKeyring(sdk.createUserKeyring(new Uint8Array(32).fill(9)));
});

beforeEach(() => {
  owned = new Map(); sent = []; routes = []; spent = []; outcome = "completed"; notes.byBlob.clear();
  Object.assign(wallet, { allowance: 0n, approvals: [], signed: [] });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const reply = (data: unknown) => new Response(JSON.stringify(data));
    if (url.endsWith("/configuration/all")) return reply({ configurations: [{
      chain: "bsc", chainId: 56, enabled: true, testnet: false, forwarderAddress: FORWARDER,
      transferLogicVerifyingKey: `0x${"ab".repeat(32)}`, genericCallLogicVerifyingKey: "cd".repeat(32),
      feeDiscoveryPk: new PublicKey(feeKeys.discoveryPublicKey).toBase64(), feeEncryptionPk: bytesToHex(feeKeys.encryptionPublicKey).slice(2),
      feeAuthorityPk: base64(bytesToHex(feeKeys.authorityPublicKey)), feeNullifierKeyCommitment: bytesToHex(feeKeys.nullifierKeyCommitment),
      tokens: [{ address: TOKEN, decimals: 18, name: "USD Coin", symbol: "USDC", feeEnabled: true }],
    }] });
    if (url.endsWith("/estimate-fee")) return reply({ baseFee: String(FEE - 10n), percentageFee: "10" });
    if (url.endsWith("/transactions/bsc")) { sent.push(body); return reply({ requestId: `r${sent.length}` }); }
    if (/\/transactions\/r\d+$/.test(url)) return reply({ status: outcome, transactionHash: "0xfeed", error: outcome === "failed" ? "proof failed" : null });
    if (url.endsWith("/add_key")) return reply({ status: "ok" });
    if (url.includes("/tags/")) return reply({ resources: [{ chain: 56, contract: "X", resources: (owned.get(url.split("/tags/")[1] as Hex) ?? []).map(n => ({ resource_payload: { blob: n.blob }, transaction_hash: "AB" })) }] });
    if (url.endsWith("/nullifying-transactions")) return reply([{ chain_id: 56, nullifiers: spent.map(tag => ({ tag: `0x${tag.toUpperCase()}`, transaction_hash: "0x1" })) }]);
    if (url === "/api/route") { routes.push(body); return reply({ depositAddress: body.dry ? undefined : DEPOSIT, amountOut: "990", minAmountOut: "980", symbol: "USDC", decimals: 6, seconds: 20 }); }
    if (url.startsWith("/api/route?")) return reply({ status: "SUCCESS", txHash: "0xbeef" });
    throw new Error(`Unexpected request: ${url}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

const engine = () => new LiveEngine(new AnomaApi("https://backend.test", "https://indexer.test"));
const business = () => businessKeyring(`0x${"41".repeat(64)}1b`);
const asset = { chainId: 56, symbol: "USDC", address: TOKEN, decimals: 18 };
const makeLink = (amount = "1000"): ClaimLink => ({ v: 1, id: newId(), seed: newSeed(), chainId: 56, symbol: "USDC", decimals: 18, amount });
const nothing = () => {};

it("derives the same business keys whichever way a wallet encodes the recovery byte", () => {
  const a = sdk.getPayAddressFromKeyring(businessKeyring(`0x${"41".repeat(64)}1b`));
  expect(sdk.getPayAddressFromKeyring(businessKeyring(`0x${"41".repeat(64)}00`))).toBe(a);
});

it("funds several one-time accounts at once, prepays their withdrawal and returns change", async () => {
  giveNote(business(), 10_000n);
  const links = [makeLink("1000"), makeLink("2000")];
  await engine().fund({ keyring: business(), asset, payouts: links.map(l => ({ seed: l.seed, amount: BigInt(l.amount) })) }, nothing);

  expect(sent).toHaveLength(1);
  const outputs = created(sent[0]);
  const paidTo = (keyring: sdk.UserKeyring) => {
    const key = new PublicKey(keyring.encryptionKeyPair.publicKey).toBase64();
    return outputs.find(o => o.witnessData.TokenTransferPersistent?.receiverEncryptionPublicKey === key);
  };
  links.forEach(l => expect(BigInt(paidTo(payoutKeyring(l.seed))!.resource.quantity)).toBeGreaterThanOrEqual(BigInt(l.amount) + FEE));
  expect(paidTo(business())).toBeDefined();
  expect(outputs.reduce((s, o) => s + BigInt(o.resource.quantity), 0n)).toBe(10_000n);
  expect(outputs[0].resource).toHaveProperty("is_ephemeral", false);
});

it("withdraws straight to the recipient when the chain matches", async () => {
  const link = makeLink();
  giveNote(payoutKeyring(link.seed), 1_200n);
  const quote = await engine().quote({ link, address: RECIPIENT, toChainId: 56 });
  const result = await engine().claim({ link, address: RECIPIENT, toChainId: 56, save: nothing }, nothing);

  expect(result).toEqual({ withdrawTx: "0xfeed" });
  const burn = created(sent[0]).find(o => o.witnessData.TokenTransferEphemeralUnwrap)!;
  expect(burn.witnessData.TokenTransferEphemeralUnwrap.receiverWalletAddress).toBe(RECIPIENT);
  expect(BigInt(burn.resource.quantity)).toBe(quote.receive);
  expect(quote.receive).toBeGreaterThanOrEqual(1_000n);
});

it("withdraws to the delivery address when the recipient picks another chain", async () => {
  const link = makeLink();
  giveNote(payoutKeyring(link.seed), 1_200n);
  const result = await engine().claim({ link, address: RECIPIENT, toChainId: 8453, save: nothing }, nothing);

  expect(result).toEqual({ withdrawTx: "0xfeed", deliveryTx: "0xbeef" });
  const burn = created(sent[0]).find(o => o.witnessData.TokenTransferEphemeralUnwrap)!;
  expect(burn.witnessData.TokenTransferEphemeralUnwrap.receiverWalletAddress).toBe(DEPOSIT);
  expect(routes[0]).toMatchObject({ dry: false, recipient: RECIPIENT, toChainId: 8453, amount: String(burn.resource.quantity) });
});

it("resumes a claim after a reload without sending a second withdrawal", async () => {
  const link = makeLink();
  giveNote(payoutKeyring(link.seed), 1_200n);
  let progress: ClaimProgress | undefined;
  await engine().claim({ link, address: RECIPIENT, toChainId: 8453, save: p => { progress = p; } }, nothing);
  const again = await engine().claim({ link, address: RECIPIENT, toChainId: 8453, progress, save: nothing }, nothing);
  expect(again.deliveryTx).toBe("0xbeef");
  expect(sent).toHaveLength(1);
});

it("reads payout state from AnomaPay", async () => {
  const link = makeLink();
  expect(await engine().payoutState(link)).toBe("unfunded");
  giveNote(payoutKeyring(link.seed), 1_200n);
  expect(await engine().payoutState(link)).toBe("funded");
  spent = [...owned.values()].flat().map(n => n.tag);
  expect(await engine().payoutState(link)).toBe("spent");
  await expect(engine().quote({ link, address: RECIPIENT, toChainId: 56 })).rejects.toThrow("not available");
});

it("reports a failed transaction", async () => {
  const link = makeLink();
  giveNote(payoutKeyring(link.seed), 1_200n);
  outcome = "failed";
  await expect(engine().claim({ link, address: RECIPIENT, toChainId: 56, save: nothing }, nothing)).rejects.toThrow("proof failed");
});

it("approves exactly the deposit amount, and only when needed", async () => {
  const deposit = () => engine().deposit({ keyring: business(), wallet: RECIPIENT, asset, amount: 700n }, nothing);
  await deposit();
  expect(wallet.approvals).toEqual([[expect.any(String), 700n]]);
  expect(wallet.signed[0].message.permitted).toEqual({ token: TOKEN, amount: 700n });
  expect(sent).toHaveLength(1);
  wallet.allowance = 700n;
  await deposit();
  expect(wallet.approvals).toHaveLength(1);
});

it("stops a deposit the wallet cannot cover before asking for approval", async () => {
  await expect(engine().deposit({ keyring: business(), wallet: RECIPIENT, asset, amount: 9_000n }, nothing)).rejects.toThrow("does not hold enough");
  expect(wallet.approvals).toHaveLength(0);
});
