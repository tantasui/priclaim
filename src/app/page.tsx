"use client";
import dynamic from "next/dynamic";

const Dashboard = dynamic(() => import("@/components/Dashboard"), { ssr: false, loading: () => <p className="loading">Loading…</p> });
export default function Page() { return <Dashboard />; }
