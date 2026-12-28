"use client";
import { useMutation } from "@tanstack/react-query";
import type { UserKeyring } from "@anomaorg/anoma-app-sdk";
import { useState } from "react";
import { parseAmount, showAmount } from "@/lib/amount";
import { chainInfo } from "@/lib/chains";
import { MAX_BATCH, parsePayoutCsv, type PayoutRow } from "@/lib/csv";
import type { Balance, Step } from "@/lib/engine/types";
import { linkUrl, type ClaimLink } from "@/lib/link";
import { createPayouts } from "@/lib/payouts";
import { CopyLink } from "./Dashboard";
import { Dialog, ErrorNote, stepText } from "./ui";

type Props = { keyring: UserKeyring; balances: Balance[]; onDone: () => void; onClose: () => void };

export function NewPayout({ keyring, balances, onDone, onClose }: Props) {
  const [batch, setBatch] = useState(false);
  const [index, setIndex] = useState(0);
  const [single, setSingle] = useState<PayoutRow>({ label: "", amount: "", note: "" });
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [step, setStep] = useState<Step>();
  const asset = balances[index] ?? balances[0];

  let rows: PayoutRow[] = [];
  let problem: unknown;
  if (batch && file) {
    try { rows = parsePayoutCsv(file.text, asset.decimals); } catch (e) { problem = e; }
  } else if (!batch && single.amount) {
    if (parseAmount(single.amount, asset.decimals)) rows = [single];
    else problem = new Error("Enter an amount above zero.");
  }
  const parsed = rows.map(r => ({ label: r.label.trim(), note: r.note.trim(), amount: parseAmount(r.amount, asset.decimals)! }));
  const total = parsed.reduce((sum, r) => sum + r.amount, 0n);
  if (!problem && total > asset.amount) problem = new Error(`That is more than your ${showAmount(asset.amount, asset.decimals)} ${asset.symbol} on this chain.`);

  const create = useMutation({ mutationFn: () => createPayouts(keyring, asset, parsed, setStep), onSettled: onDone });

  if (create.data)
    return (
      <Dialog title={create.data.length === 1 ? "Payout ready" : `${create.data.length} payouts ready`} onClose={onClose}>
        <p>Send each link only to the person it's for. <strong>Anyone who has a link can claim its money.</strong></p>
        <ul className="links">{create.data.map((link, i) => <Ready key={link.id} link={link} label={parsed[i]?.label} />)}</ul>
        <p className="hint">You can copy a link again from your dashboard until it's claimed.</p>
      </Dialog>
    );

  return (
    <Dialog title="New payout" onClose={onClose} busy={create.isPending}>
      <form onSubmit={e => { e.preventDefault(); if (parsed.length && !problem) create.mutate(); }}>
        <fieldset disabled={create.isPending}>
          <div className="switch">
            <label><input type="radio" name="kind" checked={!batch} onChange={() => setBatch(false)} /><span>One person</span></label>
            <label><input type="radio" name="kind" checked={batch} onChange={() => setBatch(true)} /><span>CSV file</span></label>
          </div>
          <label>Pay from
            <select value={index} onChange={e => setIndex(Number(e.target.value))}>
              {balances.map((b, i) => (
                <option key={i} value={i}>{b.symbol} on {chainInfo(b.chainId).name} ({showAmount(b.amount, b.decimals)} available)</option>
              ))}
            </select>
          </label>
          {batch ? (
            <label>CSV file
              <input type="file" accept=".csv,text/csv" onChange={async e => {
                const f = e.target.files?.[0];
                setFile(f && { name: f.name, text: await f.text() });
              }} />
              <small>Columns: label, amount, note. Up to {MAX_BATCH} payouts.</small>
            </label>
          ) : (
            <>
              <label>Amount
                <input inputMode="decimal" autoComplete="off" placeholder="0.00" value={single.amount} onChange={e => setSingle({ ...single, amount: e.target.value })} autoFocus />
              </label>
              <label>Recipient label <small>Optional. Only you see this.</small>
                <input maxLength={80} autoComplete="off" value={single.label} onChange={e => setSingle({ ...single, label: e.target.value })} />
              </label>
              <label>Note <small>Optional. The recipient sees this.</small>
                <input maxLength={280} autoComplete="off" value={single.note} onChange={e => setSingle({ ...single, note: e.target.value })} />
              </label>
            </>
          )}
        </fieldset>
        {batch && rows.length > 0 && !problem && <p>{rows.length} payouts, {showAmount(total, asset.decimals)} {asset.symbol} in total.</p>}
        <ErrorNote error={problem ?? create.error} />
        <button disabled={!parsed.length || !!problem || create.isPending}>
          {create.isPending ? stepText[step ?? "proving"] : rows.length > 1 ? `Create ${rows.length} links` : "Create link"}
        </button>
      </form>
    </Dialog>
  );
}

function Ready({ link, label }: { link: ClaimLink; label?: string }) {
  const url = linkUrl(location.origin, link);
  const amount = `${showAmount(BigInt(link.amount), link.decimals)} ${link.symbol}`;
  const text = `You have a ${amount} payout. Open this link to claim it on the chain you prefer:`;
  return (
    <li>
      <span><strong>{amount}</strong> {label}</span>
      <input readOnly value={url} aria-label={`Claim link for ${label || amount}`} onFocus={e => e.target.select()} />
      <span className="share">
        <CopyLink url={url} />
        <a href={`mailto:?subject=${encodeURIComponent("Your payout is ready")}&body=${encodeURIComponent(`${text}\n\n${url}`)}`}>Email</a>
        <a target="_blank" rel="noreferrer" href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`}>Telegram</a>
      </span>
    </li>
  );
}
