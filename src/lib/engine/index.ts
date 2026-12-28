import { AnomaApi } from "../anoma/api";
import { LiveEngine } from "./live";
import { simulatedEngine } from "./simulated";
import type { Engine } from "./types";

function create(): Engine {
  if (process.env.NEXT_PUBLIC_PRICLAIM_MODE !== "live") return simulatedEngine;
  const backend = process.env.NEXT_PUBLIC_ANOMA_BACKEND_URL;
  const indexer = process.env.NEXT_PUBLIC_ANOMA_INDEXER_URL;
  // Never fall back to the simulation silently: someone would believe they were paid.
  if (!backend || !indexer) throw new Error("Live mode needs NEXT_PUBLIC_ANOMA_BACKEND_URL and NEXT_PUBLIC_ANOMA_INDEXER_URL.");
  return new LiveEngine(new AnomaApi(backend.replace(/\/$/, ""), indexer.replace(/\/$/, "")));
}

export const engine = create();
