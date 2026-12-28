import { parseAmount } from "./amount";

export type PayoutRow = { label: string; amount: string; note: string };
export const MAX_BATCH = 10;

/** Minimal RFC 4180 reader: quoted fields, escaped quotes, commas and newlines inside quotes. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field.trim()); field = ""; }
    else if (c === "\n") { row.push(field.trim()); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (quoted) throw new Error("A quoted field is never closed.");
  row.push(field.trim());
  rows.push(row);
  return rows.filter(r => r.some(Boolean));
}

/** Expects a header row with `amount`, and optionally `label` and `note`. */
export function parsePayoutCsv(text: string, decimals: number): PayoutRow[] {
  const [header, ...body] = readCsv(text);
  const names = (header ?? []).map(h => h.toLowerCase());
  const at = (name: string) => names.indexOf(name);
  if (at("amount") < 0) throw new Error("Add a header row: label,amount,note");
  if (body.length === 0) throw new Error("The file has no payouts under the header row.");
  if (body.length > MAX_BATCH) throw new Error(`Use up to ${MAX_BATCH} payouts per file. This one has ${body.length}.`);
  return body.map((cells, i) => {
    const amount = cells[at("amount")] ?? "";
    if (parseAmount(amount, decimals) === undefined) throw new Error(`Row ${i + 2}: "${amount}" is not a valid amount.`);
    const note = at("note") < 0 ? "" : (cells[at("note")] ?? "");
    if (note.length > 280) throw new Error(`Row ${i + 2}: the note is longer than 280 characters.`);
    return { label: (at("label") < 0 ? "" : (cells[at("label")] ?? "")).slice(0, 80), amount, note };
  });
}
