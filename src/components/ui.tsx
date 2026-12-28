"use client";
import { useEffect, useRef } from "react";
import type { Step } from "@/lib/engine/types";

export function Dialog({ title, onClose, busy, children }: { title: string; onClose: () => void; busy?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onCancel={e => { if (busy) e.preventDefault(); }}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="quiet" disabled={busy} onClick={() => ref.current?.close()}>Close</button>
      </header>
      {children}
    </dialog>
  );
}

export const ErrorNote = ({ error }: { error: unknown }) =>
  error ? <p className="error" role="alert">{message(error)}</p> : null;

export function message(error: unknown): string {
  const e = error as { shortMessage?: string; message?: string; name?: string };
  if (/reject|denied/i.test(`${e?.name} ${e?.shortMessage}`)) return "You declined the request in your wallet.";
  return e?.shortMessage ?? e?.message ?? "Something went wrong. Try again.";
}

export const stepText: Record<Step, string> = {
  signing: "Check your wallet…",
  proving: "Creating the private transaction…",
  confirming: "Withdrawing to the chosen address…",
  delivering: "Delivering on the chosen chain…",
};
