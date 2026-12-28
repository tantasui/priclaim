# Priclaim

Pay people privately with a link. The person you pay opens it, picks a chain, pastes a wallet address and gets the money there. Built on [AnomaPay](https://anomapay.app/).

## Run it

Needs Node 22 or newer.

```bash
npm install
npm run dev      # http://localhost:3000
npm test
```

It starts in **simulation mode**: real Anoma keys, Pay Addresses and claim links, but no money and nothing onchain. Choose "Try with a demo wallet", add funds, create a payout, then open its link in another browser.

## How a payout works

1. The business connects a wallet and signs a message, which derives its private AnomaPay balance.
2. Each payout moves money privately into a **one-time AnomaPay account**. The secret for that account is in the link.
3. The recipient's browser uses the secret to withdraw everything to their address.
   - **Same chain:** AnomaPay pays the address directly.
   - **Another chain:** AnomaPay pays a [NEAR Intents 1Click](https://docs.near-intents.org/near-intents/1click-api) deposit address, which delivers on the chosen chain. AnomaPay withdrawals are single-chain, so this step is what makes chain choice work.
4. The dashboard changes from Pending to Claimed.

Priclaim never holds funds. The link's secret stays in the URL fragment, which browsers don't send to servers.

## Who can see what

| Who | Sees |
|---|---|
| Public chain | Deposits, and each claim's address and amount. Not which business funded it. |
| Priclaim's server | An encrypted record, its status and timing. For cross-chain claims it also passes on the address and amount, without storing them. |
| AnomaPay's backend and indexer | Transaction details needed for proofs, and viewing keys for finding payments |
| NEAR Intents | Address, amount and chains for cross-chain claims |
| Anyone with the link | The amount and note, and **they can claim the money** |

Matching amounts or close timing between a deposit and a claim can still suggest a connection. The business also knows each link's secret, so it could take back an unclaimed payout.

## Going live

Live mode is implemented and tested against stand-in services, but **has not yet run against the real AnomaPay services**. Before using real money:

1. Ask Heliax/Anoma for backend and indexer access, and whether browsers may call them from your domain.
2. Copy `.env.example` to `.env.local`, set `NEXT_PUBLIC_PRICLAIM_MODE=live` and both Anoma URLs.
3. Confirm these assumptions in `src/lib/anoma/api.ts`: endpoint paths (taken from SDK 0.18.1), the request body (SDK 2.x), and that fees are returned in the token's smallest unit.
4. Check that 1Click lists your token on each chain. It has no testnet.
5. Do one small deposit, payout and claim on BNB Chain, then one to Base or Arbitrum.

`NEXT_PUBLIC_` values are fixed at build time, so rebuild after changing them.

## Deploying

Create a Supabase project, run `supabase/schema.sql`, and set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Without them, statuses go to a local file, which does not work on serverless hosts such as Vercel.

## Code map

| Path | What it does |
|---|---|
| `src/lib/engine/live.ts` | Deposits, payouts, claims and cross-chain delivery with the Anoma SDK |
| `src/lib/engine/simulated.ts` | The same interface with no money |
| `src/lib/link.ts` | Claim link format and secrets |
| `src/lib/payouts.ts` | Creates, encrypts and lists payouts |
| `src/app/api` | Status records and the 1Click proxy |
| `src/components` | Dashboard and claim page |
