-- Holds only a status and an encrypted blob. Amounts, notes, labels, claim
-- secrets, and recipient addresses are never stored in readable form.
create table if not exists payouts (
  id text primary key,
  owner_tag text not null,
  claim_hash text not null,
  status text not null check (status in ('preparing', 'pending', 'claimed')),
  blob text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
create index if not exists payouts_owner_idx on payouts (owner_tag, created_at desc);

-- No policies: only the server's service role can read or write.
alter table payouts enable row level security;
