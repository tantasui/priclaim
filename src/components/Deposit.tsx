"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { UserKeyring } from "@anomaorg/anoma-app-sdk";
import { useState } from "react";
import type { Address } from "viem";
import { parseAmount } from "@/lib/amount";
import { chainInfo } from "@/lib/chains";
import { engine } from "@/lib/engine";
import type { Step } from "@/lib/engine/types";
import { Dialog, ErrorNote, stepText } from "./ui";

export function Deposit({ wallet, keyring, onDone, onClose }: { wallet: Address; keyring: UserKeyring; onDone: () => void; onClose: () => void }) {
  const assets = useQuery({ queryKey: ["assets"], queryFn: () => engine.assets() });
  const [index, setIndex] = useState(0);
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<Step>();
  const asset = assets.data?.[index];
  const parsed = asset && parseAmount(amount, asset.decimals);
  const deposit = useMutation({
    mutationFn: () => engine.deposit({ keyring, wallet, asset: asset!, amount: parsed! }, setStep),
    onSuccess: () => { onDone(); onClose(); },
  });
  return (
    <Dialog title="Add funds" onClose={onClose} busy={deposit.isPending}>
      <form onSubmit={e => { e.preventDefault(); if (parsed) deposit.mutate(); }}>
        <label>Token and chain
          <select value={index} onChange={e => setIndex(Number(e.target.value))} disabled={!assets.data || deposit.isPending}>
            {assets.data?.map((a, i) => <option key={i} value={i}>{a.symbol} on {chainInfo(a.chainId).name}</option>)}
          </select>
        </label>
        <label>Amount
          <input inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} disabled={deposit.isPending} autoFocus />
        </label>
        {amount && !parsed && <p className="error">Enter an amount above zero.</p>}
        <p className="hint">This deposit is public. Payouts you make from it afterwards are private.</p>
        <ErrorNote error={assets.error ?? deposit.error} />
        <button disabled={!parsed || deposit.isPending}>{deposit.isPending ? stepText[step ?? "proving"] : "Add funds"}</button>
      </form>
    </Dialog>
  );
}
