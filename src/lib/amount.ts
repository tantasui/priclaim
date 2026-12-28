import { formatUnits, parseUnits } from "viem";

/** Parses a user-typed amount. Returns undefined unless it is a positive, exact decimal. */
export function parseAmount(input: string, decimals: number): bigint | undefined {
  const value = input.trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(value)) return undefined;
  if ((value.split(".")[1] ?? "").length > decimals) return undefined;
  const parsed = parseUnits(value, decimals);
  return parsed > 0n ? parsed : undefined;
}

/** Formats for display, rounding down so we never overstate what someone gets. */
export function showAmount(value: bigint, decimals: number, places = 4): string {
  const [whole, fraction = ""] = formatUnits(value, decimals).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const kept = fraction.slice(0, places).replace(/0+$/, "");
  if (!kept) return grouped;
  return `${grouped}.${kept.padEnd(2, "0")}`;
}
