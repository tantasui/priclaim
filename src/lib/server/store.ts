import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export type Status = "preparing" | "pending" | "claimed";
export type PayoutRecord = {
  id: string;
  owner_tag: string;
  claim_hash: string;
  status: Status;
  blob: string;
  created_at: string;
  claimed_at: string | null;
};

export interface Store {
  /** Adds all records or none. Rejects if an id already exists. */
  insert(records: PayoutRecord[]): Promise<void>;
  get(id: string): Promise<PayoutRecord | undefined>;
  list(ownerTag: string): Promise<PayoutRecord[]>;
  /** Moves to `to` only if the current status is in `from`. Returns whether it changed. */
  transition(id: string, from: Status[], to: Status): Promise<boolean>;
}

const claimedAt = (to: Status) => (to === "claimed" ? { claimed_at: new Date().toISOString() } : {});

class SupabaseStore implements Store {
  constructor(private url: string, private key: string) {}

  private async call(query: string, init: RequestInit = {}) {
    const response = await fetch(`${this.url}/rest/v1/payouts${query}`, {
      ...init,
      cache: "no-store",
      headers: {
        apikey: this.key,
        Authorization: `Bearer ${this.key}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
    });
    if (!response.ok) throw new Error(`Status storage failed (${response.status})`);
    return (await response.json()) as PayoutRecord[];
  }

  async insert(records: PayoutRecord[]) {
    await this.call("", { method: "POST", body: JSON.stringify(records) });
  }
  async get(id: string) {
    return (await this.call(`?id=eq.${encodeURIComponent(id)}`))[0];
  }
  list(ownerTag: string) {
    return this.call(`?owner_tag=eq.${encodeURIComponent(ownerTag)}&order=created_at.desc&limit=200`);
  }
  async transition(id: string, from: Status[], to: Status) {
    const changed = await this.call(`?id=eq.${encodeURIComponent(id)}&status=in.(${from.join(",")})`, {
      method: "PATCH",
      body: JSON.stringify({ status: to, ...claimedAt(to) }),
    });
    return changed.length > 0;
  }
}

/** Single-process store for development and demos on one machine. */
export class FileStore implements Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private file: string) {}

  private async read(): Promise<Record<string, PayoutRecord>> {
    try {
      return JSON.parse(await readFile(this.file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
  }

  /** Runs one read-modify-write at a time so two claims cannot both succeed. */
  private update<T>(change: (all: Record<string, PayoutRecord>) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const all = await this.read();
      const result = change(all);
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(all, null, 2));
      await rename(`${this.file}.tmp`, this.file);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  insert(records: PayoutRecord[]) {
    return this.update(all => {
      if (records.some(r => all[r.id])) throw new Error("Payout already exists");
      for (const record of records) all[record.id] = record;
    });
  }
  async get(id: string) {
    return (await this.read())[id];
  }
  async list(ownerTag: string) {
    return Object.values(await this.read())
      .filter(r => r.owner_tag === ownerTag)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 200);
  }
  transition(id: string, from: Status[], to: Status) {
    return this.update(all => {
      const record = all[id];
      if (!record || !from.includes(record.status)) return false;
      all[id] = { ...record, status: to, ...claimedAt(to) };
      return true;
    });
  }
}

const shared = globalThis as { priclaimStore?: Store };

export function store(): Store {
  if (!shared.priclaimStore) {
    const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
    shared.priclaimStore =
      url && key
        ? new SupabaseStore(url.replace(/\/$/, ""), key)
        : new FileStore(path.join(process.cwd(), ".data", "payouts.json"));
  }
  return shared.priclaimStore;
}
