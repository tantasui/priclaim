import type { EncodedResource } from "@anomaorg/arm-bindings";
import type { FeeResponse, Parameters, SupportedChainConfig, TokenRegistry } from "@anomaorg/anoma-app-sdk";
import type { Hex } from "viem";

/**
 * HTTP client for AnomaPay's backend and indexer.
 *
 * SDK 2.x no longer ships one. Endpoint paths and response shapes come from the
 * official client in @anomaorg/anoma-app-sdk 0.18.1 (Apache-2.0). The request
 * body uses the 2.x `resources` list. Neither has been checked against the
 * running service yet: see "Going live" in the README.
 */
async function call<T>(base: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  });
  const text = await response.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch { /* some endpoints answer in plain text */ }
  if (!response.ok) {
    const detail = (data as { error?: unknown })?.error;
    // The path is left out because indexer paths contain a private viewing key.
    throw new Error(`AnomaPay request failed (${response.status})${typeof detail === "string" ? `: ${detail}` : ""}`);
  }
  return data as T;
}

const snake = (resource: EncodedResource) =>
  Object.fromEntries(Object.entries(resource).map(([k, v]) => [k.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`), v]));

/** The backend reads resource fields in snake_case and everything else in camelCase. */
export const toWire = (parameters: Parameters) => ({
  resources: parameters.resources.map(entry =>
    "consumed" in entry
      ? { consumed: { ...entry.consumed, resource: snake(entry.consumed.resource) } }
      : { created: { ...entry.created, resource: snake(entry.created.resource) } },
  ),
});

type NetworkConfiguration = Omit<SupportedChainConfig, "network" | "tokens" | "feePublicKeys"> & {
  chain: string;
  feeDiscoveryPk: string;
  feeEncryptionPk: string;
  feeAuthorityPk: string;
  feeNullifierKeyCommitment: string;
  tokens: Omit<TokenRegistry, "network">[];
};

/** Accepts hex, base64, or the SDK's own format (base64 of a quoted hex string), and insists on the length. */
export function decodeKey(value: string, length: number): Uint8Array<ArrayBuffer> {
  const fromHex = (text: string) => {
    const hex = text.replace(/^"|"$/g, "").replace(/^0x/, "");
    return hex.length === length * 2 && /^[0-9a-fA-F]+$/.test(hex)
      ? Uint8Array.from(hex.match(/../g)!, b => parseInt(b, 16))
      : undefined;
  };
  const direct = fromHex(value);
  if (direct) return direct;
  const raw = atob(value);
  const bytes = fromHex(raw) ?? Uint8Array.from(raw, c => c.charCodeAt(0));
  if (bytes.length !== length) throw new Error("AnomaPay returned a fee key in an unexpected format");
  return bytes;
}

const withoutPrefix = (hex: string) => hex.replace(/^0x/, "");

export function mapNetwork(c: NetworkConfiguration): SupportedChainConfig {
  return {
    ...c,
    network: c.chain,
    transferLogicVerifyingKey: withoutPrefix(c.transferLogicVerifyingKey),
    genericCallLogicVerifyingKey: withoutPrefix(c.genericCallLogicVerifyingKey),
    tokens: c.tokens.map(t => ({ ...t, network: c.chain })),
    feePublicKeys: {
      discoveryPublicKey: decodeKey(c.feeDiscoveryPk, 33),
      encryptionPublicKey: decodeKey(c.feeEncryptionPk, 33),
      authorityPublicKey: decodeKey(c.feeAuthorityPk, 33),
      nullifierKeyCommitment: decodeKey(c.feeNullifierKeyCommitment, 32),
    },
  };
}

export type TransactionResult = {
  status: "pending" | "validating" | "proofGeneration" | "broadcast" | "completed" | "failed";
  transactionHash?: Hex | null;
  error?: string | null;
};

type IndexedResources = {
  resources: { chain: number; contract: string; resources: { resource_payload: { blob: Hex }; transaction_hash: string }[] }[];
};
type Nullifying = { chain_id: number; nullifiers: { tag: Hex; transaction_hash: Hex }[] }[];

export class AnomaApi {
  constructor(private backend: string, private indexer: string) {}

  async networks() {
    const { configurations } = await call<{ configurations: NetworkConfiguration[] }>(this.backend, "/api/v1/configuration/all");
    return configurations.map(mapNetwork);
  }
  estimateFee(network: string, feeToken: string, transaction: Parameters) {
    return call<FeeResponse>(this.backend, `/api/v1/transactions/${network}/estimate-fee`, { feeToken, transaction: toWire(transaction) });
  }
  async send(network: string, transaction: Parameters) {
    return (await call<{ requestId: string }>(this.backend, `/api/v1/transactions/${network}`, toWire(transaction))).requestId;
  }
  result(requestId: string) {
    return call<TransactionResult>(this.backend, `/api/v1/transactions/${requestId}`);
  }

  /** Registers a viewing key so the indexer can find payments. It cannot spend. */
  watch(publicKey: Hex, secretKey: Hex) {
    return call(this.indexer, "/add_key", { public_key: publicKey, secret_key: secretKey });
  }
  resources(secretKey: Hex) {
    return call<IndexedResources>(this.indexer, `/tags/${secretKey}`);
  }
  spent(nullifiers: string[]) {
    return call<Nullifying>(this.indexer, "/nullifying-transactions", { nullifiers });
  }
}
