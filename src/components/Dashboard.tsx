"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getPayAddressFromKeyring, type UserKeyring } from "@anomaorg/anoma-app-sdk";
import { useState } from "react";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { useConnect, useConnection, useConnectors, useDisconnect, useSignMessage } from "wagmi";
import { businessKeyring, unlockMessage } from "@/lib/anoma/keys";
import { showAmount } from "@/lib/amount";
import { chainInfo } from "@/lib/chains";
import { engine } from "@/lib/engine";
import { linkUrl } from "@/lib/link";
import { listPayouts, type Payout } from "@/lib/payouts";
import { Deposit } from "./Deposit";
import { NewPayout } from "./NewPayout";
import { ErrorNote } from "./ui";

type Session = { wallet: Address; keyring: UserKeyring; demo: boolean };

/** Simulation only: a throwaway wallet, so anyone can try the product without an extension. */
async function demoSession(): Promise<Session> {
  const key = (localStorage.getItem("priclaim:demo-wallet") as Hex | null) ?? generatePrivateKey();
  localStorage.setItem("priclaim:demo-wallet", key);
  const account = privateKeyToAccount(key);
  return { wallet: account.address, demo: true, keyring: businessKeyring(await account.signMessage({ message: unlockMessage(account.address) })) };
}

export default function Dashboard() {
  const [session, setSession] = useState<Session>();
  const { address } = useConnection();
  const disconnect = useDisconnect();
  // Switching accounts in the wallet must never show the previous account's balance.
  const active = session && (session.demo || session.wallet === address) ? session : undefined;
  const leave = () => { setSession(undefined); disconnect.mutate(); };
  return (
    <>
      <nav>
        <span className="brand">Priclaim</span>
        {active && (
          <span className="account">
            {active.demo ? "Demo wallet" : `${active.wallet.slice(0, 6)}…${active.wallet.slice(-4)}`}
            <button type="button" className="quiet" onClick={leave}>Disconnect</button>
          </span>
        )}
      </nav>
      {active ? <Account key={active.wallet} {...active} /> : <Welcome onUnlock={setSession} />}
    </>
  );
}

function Welcome({ onUnlock }: { onUnlock: (s: Session) => void }) {
  const { address, isConnected } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const sign = useSignMessage();
  const [error, setError] = useState<unknown>();
  // Named wallets make the generic "Injected" entry redundant.
  const wallets = connectors.length > 1 ? connectors.filter(c => c.id !== "injected") : connectors;
  const hasWallet = typeof window !== "undefined" && "ethereum" in window;

  const run = async (action: () => Promise<Session>) => {
    setError(undefined);
    try { onUnlock(await action()); } catch (e) { setError(e); }
  };

  return (
    <main className="welcome">
      <h1>Pay people privately. They pick the chain.</h1>
      <p className="lead">Send a payout as a link. The person you pay chooses a chain, pastes an address and gets the money in their wallet.</p>
      <div className="actions">
        {isConnected && address ? (
          <button type="button" disabled={sign.isPending} onClick={() => run(async () => ({
            wallet: address, demo: false, keyring: businessKeyring(await sign.mutateAsync({ message: unlockMessage(address) })),
          }))}>{sign.isPending ? "Check your wallet…" : "Unlock private balance"}</button>
        ) : (
          (wallets.length > 1 || hasWallet) && wallets.map(connector => (
            <button type="button" key={connector.uid} disabled={connect.isPending} onClick={() => connect.mutate({ connector })}>
              Connect {connector.name === "Injected" ? "wallet" : connector.name}
            </button>
          ))
        )}
        {!isConnected && wallets.length <= 1 && !hasWallet && engine.mode === "live" && (
          <p>No wallet found. Install a browser wallet such as MetaMask or Rabby, then reload.</p>
        )}
        {engine.mode === "simulation" && !isConnected && (
          <button type="button" className={hasWallet ? "secondary" : ""} onClick={() => run(demoSession)}>Try with a demo wallet</button>
        )}
      </div>
      {isConnected && <p className="hint">You'll sign a message to open your private balance. It costs nothing.</p>}
      <ErrorNote error={error ?? connect.error} />
      <dl className="facts">
        <div><dt>What stays private</dt><dd>The public chain doesn't show that your business funded a payout.</dd></div>
        <div><dt>What is public</dt><dd>Your deposits, and the address and amount when a payout is claimed. Matching amounts or timing can hint at a link.</dd></div>
      </dl>
    </main>
  );
}

function Account({ wallet, keyring }: Session) {
  const queries = useQueryClient();
  const [open, setOpen] = useState<"deposit" | "payout">();
  const balances = useQuery({ queryKey: ["balances", wallet], queryFn: () => engine.balances(keyring), refetchInterval: 15_000 });
  const payouts = useQuery({ queryKey: ["payouts", wallet], queryFn: () => listPayouts(keyring), refetchInterval: 10_000 });
  const refresh = () => queries.invalidateQueries();
  const waiting = payouts.data?.filter(p => p.status === "pending").length ?? 0;

  return (
    <main>
      <section className="balance" aria-label="Private balance">
        <div>
          <h1>Private balance</h1>
          {balances.isPending && <p className="hint">Checking your balance…</p>}
          <ErrorNote error={balances.error} />
          {balances.data?.length === 0 && <p>Nothing here yet. Add funds to start paying people.</p>}
          <ul className="holdings">
            {balances.data?.map(b => (
              <li key={`${b.chainId}${b.symbol}`}>
                <strong>{showAmount(b.amount, b.decimals)} {b.symbol}</strong>
                <span>on {chainInfo(b.chainId).name}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="actions">
          <button type="button" className="onDark" onClick={() => setOpen("payout")} disabled={!balances.data?.length}>New payout</button>
          <button type="button" className="secondary onDark" onClick={() => setOpen("deposit")}>Add funds</button>
        </div>
        <details>
          <summary>Already have funds in AnomaPay?</summary>
          <p>Send them to this Pay Address from the AnomaPay app:</p>
          <code>{getPayAddressFromKeyring(keyring)}</code>
        </details>
      </section>

      <section aria-label="Payouts">
        <h2>Payouts{waiting > 0 && <span className="count"> {waiting} waiting to be claimed</span>}</h2>
        <ErrorNote error={payouts.error} />
        {payouts.isPending && <p className="hint">Loading payouts…</p>}
        {payouts.data?.length === 0 && <p className="empty">Payouts you create will show up here.</p>}
        {!!payouts.data?.length && (
          <ul className="payouts">{payouts.data.map(p => <Row key={p.id} payout={p} />)}</ul>
        )}
      </section>

      {open === "deposit" && <Deposit wallet={wallet} keyring={keyring} onDone={refresh} onClose={() => setOpen(undefined)} />}
      {open === "payout" && balances.data && (
        <NewPayout keyring={keyring} balances={balances.data} onDone={refresh} onClose={() => setOpen(undefined)} />
      )}
    </main>
  );
}

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const statusText = { preparing: "Not funded", pending: "Pending", claimed: "Claimed" } as const;

function Row({ payout }: { payout: Payout }) {
  const { link, label, status } = payout;
  return (
    <li>
      <div>
        <strong>{label || "Unlabelled payout"}</strong>
        <span>{link.note || `Sent from ${chainInfo(link.chainId).name}`}</span>
      </div>
      <strong className="amount">{showAmount(BigInt(link.amount), link.decimals)} {link.symbol}</strong>
      <span className={`status ${status}`}>
        {statusText[status]} <small>{date(status === "claimed" && payout.claimedAt ? payout.claimedAt : payout.createdAt)}</small>
      </span>
      {status === "pending" ? <CopyLink url={linkUrl(location.origin, link)} label={`Copy link for ${label || "payout"}`} /> : <span />}
    </li>
  );
}

export function CopyLink({ url, label }: { url: string; label?: string }) {
  const [state, setState] = useState("Copy link");
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setState("Copied"); } catch { setState("Copy failed"); }
    setTimeout(() => setState("Copy link"), 2000);
  };
  return <button type="button" className="secondary small" aria-label={state === "Copy link" ? label : state} onClick={copy}>{state}</button>;
}
