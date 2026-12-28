import { isAddress, zeroAddress } from "viem";
import { z } from "zod";
import { CHAINS, SYMBOLS } from "@/lib/chains";

/**
 * Server side of cross-chain delivery through NEAR Intents 1Click. It keeps the
 * optional partner token out of the browser. Nothing here is stored or logged.
 */
const API = "https://1click.chaindefuser.com/v0";
const headers = (): Record<string, string> => ({
  "Content-Type": "application/json",
  ...(process.env.ONE_CLICK_JWT ? { Authorization: `Bearer ${process.env.ONE_CLICK_JWT}` } : {}),
});

type RouteToken = { assetId: string; blockchain: string; symbol: string; decimals: number; contractAddress?: string };

const address = z.string().refine(a => isAddress(a) && a !== zeroAddress);
const body = z.object({
  dry: z.boolean(),
  fromChainId: z.number(),
  fromToken: address,
  toChainId: z.number(),
  symbol: z.enum(SYMBOLS as [string, ...string[]]),
  amount: z.string().regex(/^[1-9]\d{0,60}$/),
  recipient: address,
});

const fail = (error: string, status = 502) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Invalid route request", 400);
  const input = parsed.data;
  const from = CHAINS.find(c => c.id === input.fromChainId);
  const to = CHAINS.find(c => c.id === input.toChainId);
  if (!from || !to) return fail("Unsupported chain", 400);

  try {
    const tokenResponse = await fetch(`${API}/tokens`, { headers: headers(), next: { revalidate: 300 } });
    if (!tokenResponse.ok) return fail("Cross-chain delivery is unavailable right now.");
    const tokens = (await tokenResponse.json()) as RouteToken[];
    const origin = tokens.find(
      t => t.blockchain === from.routeKey && t.contractAddress?.toLowerCase() === input.fromToken.toLowerCase(),
    );
    const on = (symbol: string) => tokens.find(t => t.blockchain === to.routeKey && t.symbol === symbol);
    const destination = on(input.symbol) ?? on("USDC");
    if (!origin || !destination) return fail(`No route from ${from.name} to ${to.name} for ${input.symbol}.`, 422);

    const quoteResponse = await fetch(`${API}/quote`, {
      method: "POST",
      headers: headers(),
      cache: "no-store",
      body: JSON.stringify({
        dry: input.dry,
        swapType: "EXACT_INPUT",
        slippageTolerance: 100,
        originAsset: origin.assetId,
        depositType: "ORIGIN_CHAIN",
        destinationAsset: destination.assetId,
        amount: input.amount,
        refundTo: input.recipient,
        refundType: "ORIGIN_CHAIN",
        recipient: input.recipient,
        recipientType: "DESTINATION_CHAIN",
        // Leaves room for proof generation before the deposit lands.
        deadline: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
    });
    const result = await quoteResponse.json().catch(() => null);
    if (!quoteResponse.ok || !result?.quote)
      return fail(typeof result?.message === "string" ? result.message : "No cross-chain quote available.", 422);
    const { depositAddress, amountIn, amountOut, minAmountOut, timeEstimate } = result.quote;
    if (String(amountIn) !== input.amount) return fail("The cross-chain quote did not match the payout amount.");
    if (!input.dry && !isAddress(depositAddress ?? "")) return fail("The cross-chain quote had no deposit address.");
    return Response.json({
      depositAddress: input.dry ? undefined : depositAddress,
      amountOut: String(amountOut),
      minAmountOut: String(minAmountOut ?? amountOut),
      symbol: destination.symbol,
      decimals: destination.decimals,
      seconds: Number(timeEstimate ?? 60),
    });
  } catch {
    return fail("Cross-chain delivery is unavailable right now.");
  }
}

export async function GET(request: Request) {
  const deposit = new URL(request.url).searchParams.get("depositAddress") ?? "";
  if (!isAddress(deposit)) return fail("Invalid deposit address", 400);
  try {
    const response = await fetch(`${API}/status?depositAddress=${deposit}`, { headers: headers(), cache: "no-store" });
    if (!response.ok) return fail("Could not check delivery status.");
    const result = await response.json();
    return Response.json({
      status: String(result.status),
      txHash: result.swapDetails?.destinationChainTxHashes?.[0]?.hash,
    });
  } catch {
    return fail("Could not check delivery status.");
  }
}
