"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { showAmount } from "@/lib/amount";
import { CHAINS, chainInfo, txUrl } from "@/lib/chains";
import { engine } from "@/lib/engine";
import { TransactionFailed, type ClaimProgress, type ClaimResult, type Step } from "@/lib/engine/types";
import { decodeLink, type ClaimLink } from "@/lib/link";
import { getStatus, setStatus } from "@/lib/payouts";
import { ErrorNote, stepText } from "./ui";

export default function Claim() {
  const [fragment, setFragment] = useState(location.hash);
  useEffect(() => {
    const update = () => setFragment(location.hash);
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  const link = decodeLink(fragment);
  return (
    <main className="claim">
      <span className="brand">Priclaim</span>
      {link ? <Payout key={link.id} link={link} /> : (
        <article className="slip"><h1>This link isn't complete</h1><p>Part of it may have been cut off when it was copied. Ask the sender for the full link.</p></article>
      )}
    </main>
  );
}

const progressKey = (link: ClaimLink) => `priclaim:claim:${link.id}`;
function savedProgress(link: ClaimLink): ClaimProgress | undefined {
  try { return JSON.parse(localStorage.getItem(progressKey(link)) ?? "null") ?? undefined; } catch { return undefined; }
}

async function loadState(link: ClaimLink): Promise<"ready" | "claimed" | "unfunded"> {
  const [server, actual] = await Promise.all([getStatus(link.id), engine.payoutState(link)]);
  if (actual) return actual === "spent" ? "claimed" : actual === "funded" ? "ready" : "unfunded";
  return server === "claimed" ? "claimed" : server === "pending" ? "ready" : "unfunded";
}

function useSettled(value: string) {
  const [settled, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), 400); return () => clearTimeout(t); }, [value]);
  return settled;
}

function Payout({ link }: { link: ClaimLink }) {
  const [resume, setResume] = useState(() => savedProgress(link));
  const [toChainId, setChain] = useState<number | undefined>(resume?.toChainId);
  const [typed, setTyped] = useState<string>(resume?.address ?? "");
  const [step, setStep] = useState<Step>();

  const state = useQuery({ queryKey: ["claim", link.id], queryFn: () => loadState(link), refetchInterval: q => (q.state.data === "unfunded" ? 5_000 : false) });
  const text = typed.trim();
  const address = isAddress(text) && text !== zeroAddress ? getAddress(text) : undefined;
  const settled = useSettled(address ?? "");
  const amount = `${showAmount(BigInt(link.amount), link.decimals)} ${link.symbol}`;

  const claim = useMutation<ClaimResult, Error, { address: Address; toChainId: number; progress?: ClaimProgress }>({
    mutationFn: async ({ progress, ...to }) => {
      try {
        const result = await engine.claim({
          link, ...to, progress,
          save: p => { localStorage.setItem(progressKey(link), JSON.stringify(p)); setResume(p); },
        }, setStep);
        const recorded = setStatus(link, "claimed");
        // In live mode the money has already arrived, so a status hiccup must not look like a failure.
        await (engine.mode === "live" ? recorded.catch(() => undefined) : recorded);
        localStorage.removeItem(progressKey(link));
        return result;
      } catch (error) {
        if (error instanceof TransactionFailed) { localStorage.removeItem(progressKey(link)); setResume(undefined); }
        throw error;
      }
    },
  });

  const quote = useQuery({
    queryKey: ["quote", link.id, toChainId, settled],
    queryFn: () => engine.quote({ link, toChainId: toChainId!, address: settled as Address }),
    enabled: state.data === "ready" && !!toChainId && !!settled && settled === address && claim.isIdle && !resume,
    retry: 1, staleTime: 30_000, refetchInterval: 45_000,
  });

  if (claim.data) {
    const chain = chainInfo(claim.variables.toChainId);
    return (
      <article className="slip done">
        <p className="kicker">Payout claimed</p>
        <h1>{quote.data ? `${showAmount(quote.data.receive, quote.data.decimals)} ${quote.data.symbol}` : amount}</h1>
        <dl>
          <div><dt>Sent to</dt><dd className="mono">{claim.variables.address}</dd></div>
          <div><dt>Chain</dt><dd>{chain.name}</dd></div>
        </dl>
        {claim.data.deliveryTx ? <a href={txUrl(chain.id, claim.data.deliveryTx)} target="_blank" rel="noreferrer">View on explorer</a>
          : claim.data.withdrawTx ? <a href={txUrl(link.chainId, claim.data.withdrawTx)} target="_blank" rel="noreferrer">View withdrawal on explorer</a>
          : engine.mode === "simulation" && <p className="hint">This was a simulation, so there's no onchain transaction to view.</p>}
      </article>
    );
  }

  const busy = claim.isPending;
  // A claim already under way must finish before "already claimed" can apply.
  const usable = state.data === "ready" || !!resume;
  return (
    <article className="slip">
      <p className="kicker">You've been paid</p>
      <h1>{amount}</h1>
      {link.note && <p className="note">{link.note}</p>}
      <hr />
      {state.isPending && !resume && <p className="hint">Checking your payout…</p>}
      {!resume && <ErrorNote error={state.error} />}
      {!resume && !busy && state.data === "claimed" && <p><strong>This payout has already been claimed.</strong> If that wasn't you, contact the sender.</p>}
      {!resume && state.data === "unfunded" && <p>The sender is still preparing this payout. This page updates when it's ready.</p>}
      {resume && !busy && (
        <div className="stack">
          <p>You already started this claim to <span className="mono">{resume.address}</span> on {chainInfo(resume.toChainId).name}.</p>
          <ErrorNote error={claim.error} />
          <button type="button" onClick={() => claim.mutate({ address: resume.address, toChainId: resume.toChainId, progress: resume })}>Check on my claim</button>
        </div>
      )}
      {usable && (!resume || busy) && (
        <form onSubmit={e => { e.preventDefault(); if (address && toChainId && quote.data) claim.mutate({ address, toChainId }); }}>
          <fieldset disabled={busy} className="chains">
            <legend>Where do you want it?</legend>
            {CHAINS.map(c => (
              <label key={c.id}>
                <input type="radio" name="chain" checked={toChainId === c.id} onChange={() => { setChain(c.id); claim.reset(); }} />
                <span>{c.name}</span>
              </label>
            ))}
          </fieldset>
          <label>Your wallet address{toChainId ? ` on ${chainInfo(toChainId).name}` : ""}
            <input className="mono" spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="0x…" value={typed} disabled={busy}
              aria-invalid={!!text && !address} onChange={e => { setTyped(e.target.value); claim.reset(); }} />
          </label>
          {text && !address && <p className="error">That isn't a valid wallet address. Copy it again from your wallet.</p>}
          {toChainId && toChainId !== link.chainId && (
            <p className="hint">Use an address you control on both chains, not an exchange deposit address. If delivery fails, the money goes back to it on {chainInfo(link.chainId).name}.</p>
          )}
          {quote.data && (
            <p className="receive">You'll receive about <strong>{showAmount(quote.data.receive, quote.data.decimals)} {quote.data.symbol}</strong> in under {Math.max(1, Math.ceil(quote.data.seconds / 60))} min
              {quote.data.minimum < quote.data.receive && <small>At least {showAmount(quote.data.minimum, quote.data.decimals)} {quote.data.symbol}</small>}
            </p>
          )}
          <ErrorNote error={claim.error ?? quote.error} />
          <button disabled={busy || !quote.data}>{busy ? stepText[step ?? "proving"] : quote.isFetching && !quote.data ? "Getting the amount…" : "Claim payout"}</button>
          <p className="hint" aria-live="polite">{busy ? "Keep this page open until it's done." : "The address and amount you claim will be visible onchain. The sender's wallet won't be."}</p>
        </form>
      )}
    </article>
  );
}
