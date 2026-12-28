import { NullifierKey, randomBytes } from "@anomaorg/arm-bindings";
import {
  attachNullifiers, deserializeResourcesPayload, getResourcesForToken, getUserPublicKeysFromKeyring, initSdk,
  ParametersDraftResolver, PayloadBuilder, pickNonEphemeralResources, TransferBuilder,
  type AppResource, type Parameters, type Receiver, type SupportedChainConfig, type TokenRegistry, type UserKeyring,
} from "@anomaorg/anoma-app-sdk";
import { getWalletClient, switchChain, waitForTransactionReceipt, readContract } from "wagmi/actions";
import { bytesToBigInt, bytesToHex, erc20Abi, hexToBytes, maxUint256, type Address, type Hex } from "viem";
import { AnomaApi } from "../anoma/api";
import { payoutKeyring } from "../anoma/keys";
import { CHAINS, SYMBOLS } from "../chains";
import type { ClaimLink } from "../link";
import { wagmiConfig } from "../wagmi";
import { TransactionFailed, type Asset, type ClaimProgress, type Engine } from "./types";

const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as const;
const POLL_MS = 2_000;
const TX_TIMEOUT_MS = 10 * 60_000;
const DELIVERY_TIMEOUT_MS = 20 * 60_000;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(""));
const bare = (hex: string) => hex.replace(/^0x/, "").toLowerCase();
const sum = (resources: AppResource[]) => resources.reduce((total, r) => total + r.quantity, 0n);

type RouteQuote = {
  depositAddress?: Address; amountOut: string; minAmountOut: string; symbol: string; decimals: number; seconds: number;
};

async function route(body: unknown): Promise<RouteQuote> {
  const response = await fetch("/api/route", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "No cross-chain quote available.");
  return result;
}

export class LiveEngine implements Engine {
  mode = "live" as const;
  private networksOnce?: Promise<SupportedChainConfig[]>;
  private builders = new Map<number, Promise<TransferBuilder>>();
  private watched = new Map<Hex, Promise<unknown>>();
  /** Spent in this session but maybe not indexed yet. */
  private justSpent = new Set<string>();

  constructor(private api: AnomaApi) {}

  private networks() {
    this.networksOnce ??= this.api
      .networks()
      .then(all => all.filter(n => n.enabled && !n.testnet && CHAINS.some(c => c.id === n.chainId)))
      .catch(error => { this.networksOnce = undefined; throw error; });
    return this.networksOnce;
  }

  private async context(chainId: number, symbol: string) {
    const network = (await this.networks()).find(n => n.chainId === chainId);
    const token = network?.tokens.find(t => t.symbol === symbol && t.feeEnabled);
    if (!network || !token) throw new Error(`AnomaPay does not support ${symbol} on this chain right now.`);
    let builder = this.builders.get(chainId);
    if (!builder) this.builders.set(chainId, (builder = TransferBuilder.init(network.transferLogicVerifyingKey)));
    return { network, token, builder: await builder };
  }

  /** Every private note a keyring holds, with whether it was already spent. */
  private async notes(keyring: UserKeyring) {
    await initSdk();
    const networks = await this.networks();
    const secret = bytesToHex(keyring.discoveryKeyPair.privateKey);
    let watch = this.watched.get(secret);
    if (!watch) {
      watch = this.api.watch(bytesToHex(keyring.discoveryKeyPair.publicKey), secret);
      watch.catch(() => this.watched.delete(secret));
      this.watched.set(secret, watch);
    }
    await watch;
    const { resources } = await this.api.resources(secret);
    const encrypted = resources.flatMap(group =>
      group.resources.map(r => ({
        payload: r.resource_payload.blob, transactionHash: r.transaction_hash, transactionTimestamp: 0, chainId: group.chain,
      })),
    );
    const owned = attachNullifiers(
      pickNonEphemeralResources(await deserializeResourcesPayload(keyring.encryptionKeyPair.privateKey, encrypted)),
      new NullifierKey(keyring.nullifierKeyPair.nk),
    );
    if (owned.length === 0) return [];
    const spent = new Set(
      (await this.api.spent(owned.map(o => o.nullifierHex))).flatMap(g => g.nullifiers.map(n => bare(n.tag))),
    );
    return owned.flatMap(o => {
      const network = networks.find(n => n.chainId === o.chainId);
      if (!network) return [];
      const tag = bare(o.nullifierHex);
      const resource: AppResource = {
        ...o.encoded, chainId: o.chainId, network: network.network, erc20TokenAddress: o.erc20TokenAddress, forwarder: o.forwarder,
      };
      return { resource, tag, spent: spent.has(tag) || this.justSpent.has(tag) };
    });
  }

  private async spendable(keyring: UserKeyring, chainId: number, token: TokenRegistry) {
    const unspent = (await this.notes(keyring)).filter(n => !n.spent && n.resource.chainId === chainId);
    const matching = getResourcesForToken(token.address, unspent.map(n => n.resource));
    return { resources: matching, tags: unspent.filter(n => matching.includes(n.resource)).map(n => n.tag) };
  }

  private build(
    ctx: { network: SupportedChainConfig; token: TokenRegistry; builder: TransferBuilder },
    keyring: UserKeyring, resources: AppResource[], receivers: Receiver[], fee: bigint,
  ): Parameters {
    const draft = new ParametersDraftResolver(
      ctx.builder, getUserPublicKeysFromKeyring(keyring), keyring.nullifierKeyPair.nk, ctx.network,
    );
    receivers.forEach(r => draft.addReceiver(r));
    draft.addReceiver({ type: "AnomaAddress", userPublicKeys: ctx.network.feePublicKeys, quantity: fee, token: ctx.token });
    return new PayloadBuilder(draft.build(resources)).withAuthorization(keyring.authorityKeyPair.privateKey).build();
  }

  /** The fee depends on the transaction and the transaction contains the fee, so iterate until it covers itself. */
  private async settleFee(network: string, token: TokenRegistry, build: (fee: bigint) => Parameters) {
    let fee = 1n;
    for (let attempt = 0; attempt < 5; attempt++) {
      const parameters = build(fee);
      const estimate = await this.api.estimateFee(network, token.address, parameters);
      const needed = BigInt(estimate.baseFee) + BigInt(estimate.percentageFee);
      if (needed <= fee) return { fee, parameters };
      fee = needed + needed / 20n; // 5% headroom for price movement
    }
    throw new Error("The network fee is changing quickly. Try again in a moment.");
  }

  private async finish(requestId: string): Promise<Hex | undefined> {
    const stopAt = Date.now() + TX_TIMEOUT_MS;
    let failures = 0;
    while (Date.now() < stopAt) {
      const result = await this.api.result(requestId).catch(error => {
        if (++failures >= 10) throw error;
        return undefined;
      });
      if (result) failures = 0;
      if (result?.status === "completed") return result.transactionHash ?? undefined;
      if (result?.status === "failed") throw new TransactionFailed(result.error ?? "AnomaPay could not complete the transaction.");
      await pause(POLL_MS);
    }
    throw new Error("This is taking longer than usual. Your funds are safe. Reload the page to keep checking.");
  }

  async assets(): Promise<Asset[]> {
    return (await this.networks()).flatMap(n =>
      n.tokens
        .filter(t => t.feeEnabled && SYMBOLS.includes(t.symbol))
        .map(t => ({ chainId: n.chainId, symbol: t.symbol, address: t.address, decimals: t.decimals })),
    );
  }

  async balances(keyring: UserKeyring) {
    const [assets, notes] = await Promise.all([this.assets(), this.notes(keyring)]);
    const unspent = notes.filter(n => !n.spent).map(n => n.resource);
    return assets
      .map(a => ({ ...a, amount: sum(getResourcesForToken(a.address, unspent.filter(r => r.chainId === a.chainId))) }))
      .filter(b => b.amount > 0n);
  }

  deposit: Engine["deposit"] = async ({ keyring, wallet, asset, amount }, onStep) => {
    const { network, token, builder } = await this.context(asset.chainId, asset.symbol);
    onStep("signing");
    const chainId = network.chainId as (typeof wagmiConfig)["chains"][number]["id"];
    await switchChain(wagmiConfig, { chainId });
    const client = await getWalletClient(wagmiConfig, { chainId, account: wallet });
    const onchain = { address: token.address, abi: erc20Abi, chainId } as const;
    const held = await readContract(wagmiConfig, { ...onchain, functionName: "balanceOf", args: [wallet] });
    if (held < amount) throw new Error(`Your wallet does not hold enough ${token.symbol} on this chain.`);
    const allowed = await readContract(wagmiConfig, { ...onchain, functionName: "allowance", args: [wallet, PERMIT2] });
    if (allowed < amount) {
      const hash = await client.writeContract({ address: token.address, abi: erc20Abi, functionName: "approve", args: [PERMIT2, maxUint256] });
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash, chainId });
      if (receipt.status !== "success") throw new TransactionFailed("The token approval failed.");
    }

    const mint = builder.client.createMintResources({
      userAddress: wallet, forwarderAddress: network.forwarderAddress, token: token.address, quantity: amount, keyring,
    });
    const nonce = randomBytes();
    const deadline = Math.floor(Date.now() / 1000) + 30 * 60;
    const signature = await client.signTypedData({
      domain: { name: "Permit2", chainId, verifyingContract: PERMIT2 },
      types: {
        PermitWitnessTransferFrom: [
          { name: "permitted", type: "TokenPermissions" },
          { name: "spender", type: "address" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
          { name: "witness", type: "Witness" },
        ],
        TokenPermissions: [{ name: "token", type: "address" }, { name: "amount", type: "uint256" }],
        Witness: [{ name: "actionTreeRoot", type: "bytes32" }],
      },
      primaryType: "PermitWitnessTransferFrom",
      message: {
        permitted: { token: token.address, amount },
        spender: network.forwarderAddress,
        nonce: bytesToBigInt(nonce),
        deadline: BigInt(deadline),
        witness: { actionTreeRoot: `0x${bare(mint.actionTree.toWitness())}` },
      },
    });
    const parameters = builder.buildMintParameters(
      mint, { deadline, nonce: toBase64(nonce), signature: toBase64(hexToBytes(signature)) }, wallet, token.address, keyring,
    );
    onStep("proving");
    await this.finish(await this.api.send(network.network, parameters));
  };

  fund: Engine["fund"] = async ({ keyring, asset, payouts }, onStep) => {
    const ctx = await this.context(asset.chainId, asset.symbol);
    const { resources, tags } = await this.spendable(keyring, asset.chainId, ctx.token);
    if (resources.length === 0) throw new Error("Add funds to your private balance first.");
    onStep("proving");
    const receivers = (list: typeof payouts, reserve: bigint): Receiver[] =>
      list.map(p => ({
        type: "AnomaAddress",
        userPublicKeys: getUserPublicKeysFromKeyring(payoutKeyring(p.seed)),
        quantity: p.amount + reserve,
        token: ctx.token,
      }));
    // The recipient has no balance to pay the withdrawal fee, so the business
    // prepays it. A one-payout transfer has the same shape as a withdrawal.
    const single = await this.settleFee(ctx.network.network, ctx.token, fee =>
      this.build(ctx, keyring, resources, receivers(payouts.slice(0, 1), 0n), fee));
    const reserve = single.fee + single.fee / 4n;
    const { parameters } = await this.settleFee(ctx.network.network, ctx.token, fee =>
      this.build(ctx, keyring, resources, receivers(payouts, reserve), fee));
    await this.finish(await this.api.send(ctx.network.network, parameters));
    // Which notes were consumed is up to the SDK, so hide only the ones it used.
    const used = new Set(parameters.resources.flatMap(r => ("consumed" in r ? [r.consumed.resource.nonce] : [])));
    resources.forEach((r, i) => { if (used.has(r.nonce)) this.justSpent.add(tags[i]); });
  };

  payoutState: Engine["payoutState"] = async link => {
    const { token } = await this.context(link.chainId, link.symbol);
    const notes = (await this.notes(payoutKeyring(link.seed))).filter(
      n => n.resource.chainId === link.chainId && getResourcesForToken(token.address, [n.resource]).length > 0,
    );
    if (sum(notes.filter(n => !n.spent).map(n => n.resource)) >= BigInt(link.amount)) return "funded";
    return notes.some(n => n.spent) ? "spent" : "unfunded";
  };

  /** Builds a withdrawal of everything the payout holds, minus the fee it prepaid. */
  private async prepare(link: ClaimLink, to: Address) {
    const ctx = await this.context(link.chainId, link.symbol);
    const keyring = payoutKeyring(link.seed);
    const { resources } = await this.spendable(keyring, link.chainId, ctx.token);
    const held = sum(resources);
    if (held < BigInt(link.amount)) throw new Error("The funds for this payout are not available yet.");
    const withdraw = (fee: bigint, destination = to) => {
      if (fee >= held) throw new Error("The network fee is higher than this payout right now. Try again later.");
      return this.build(ctx, keyring, resources, [{ type: "EvmAddress", address: destination, quantity: held - fee, token: ctx.token }], fee);
    };
    const { fee } = await this.settleFee(ctx.network.network, ctx.token, withdraw);
    return { ctx, amount: held - fee, build: (destination: Address) => withdraw(fee, destination) };
  }

  quote: Engine["quote"] = async ({ link, address, toChainId }) => {
    const { ctx, amount } = await this.prepare(link, address);
    if (toChainId === link.chainId)
      return { receive: amount, minimum: amount, symbol: link.symbol, decimals: ctx.token.decimals, seconds: 45 };
    const q = await route({
      dry: true, fromChainId: link.chainId, fromToken: ctx.token.address, toChainId, symbol: link.symbol,
      amount: amount.toString(), recipient: address,
    });
    return { receive: BigInt(q.amountOut), minimum: BigInt(q.minAmountOut), symbol: q.symbol, decimals: q.decimals, seconds: 45 + q.seconds };
  };

  claim: Engine["claim"] = async ({ link, address, toChainId, progress, save }, onStep) => {
    let current: ClaimProgress = progress ?? { address, toChainId };
    if (!current.requestId) {
      onStep("proving");
      const { ctx, amount, build } = await this.prepare(link, address);
      let destination = address;
      if (toChainId !== link.chainId) {
        const q = await route({
          dry: false, fromChainId: link.chainId, fromToken: ctx.token.address, toChainId, symbol: link.symbol,
          amount: amount.toString(), recipient: address,
        });
        destination = q.depositAddress!;
        current = { ...current, depositAddress: destination };
      }
      const requestId = await this.api.send(ctx.network.network, build(destination));
      current = { ...current, requestId };
      save(current);
    }
    onStep("confirming");
    const withdrawTx = await this.finish(current.requestId!);
    if (!current.depositAddress) return { withdrawTx };
    onStep("delivering");
    return { withdrawTx, deliveryTx: await this.delivered(current.depositAddress) };
  };

  private async delivered(depositAddress: Address): Promise<Hex | undefined> {
    const stopAt = Date.now() + DELIVERY_TIMEOUT_MS;
    while (Date.now() < stopAt) {
      const response = await fetch(`/api/route?depositAddress=${depositAddress}`).catch(() => undefined);
      if (response?.ok) {
        const { status, txHash } = (await response.json()) as { status: string; txHash?: Hex };
        if (status === "SUCCESS") return txHash;
        if (status === "REFUNDED" || status === "FAILED")
          throw new Error("Cross-chain delivery did not complete. The money is returned to your address on the chain it was sent from.");
      }
      await pause(POLL_MS * 2);
    }
    throw new Error("Delivery is taking longer than usual. Reload this page to keep checking.");
  }
}
