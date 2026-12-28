"use client";
import dynamic from "next/dynamic";

const Claim = dynamic(() => import("@/components/Claim"), { ssr: false, loading: () => <p className="loading">Opening your payout…</p> });
export default function Page() { return <Claim />; }
