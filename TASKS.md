# Priclaim tasks

Two developers. Submissions close **January 15, 2027, 23:59 UTC**; aim to submit by January 13.

- **Dev A, money:** AnomaPay, deposits, withdrawals, cross-chain delivery
- **Dev B, product:** screens, hosting, user testing, demo and submission

Put your names here: Dev A = ______ , Dev B = ______

## Phase 1: working simulation (done)

On `main`: dashboard, payout links, CSV upload, claim page, status tracking, and live-mode code that has not yet run against the real AnomaPay.

## Phase 2: get connected (Dec 29 – Jan 2)

**Dev A**
- [ ] A1. Ask Anoma/Heliax for backend and indexer access, and whether browsers may call them from our domain. *Do this first.*
- [ ] A2. Use the AnomaPay app by hand: one small deposit and one withdrawal.
- [ ] A3. Once access arrives, check `src/lib/anoma/api.ts` against the real service: paths, request body, fee units. *Done when the dashboard loads a real balance.*
- [ ] A4. Check that 1Click lists USDC and USDT on BNB Chain, Base and Arbitrum.

**Dev B**
- [ ] B1. Confirm the open rules on HackQuest: team size, eligibility, video length, whether mainnet is required. Register the team.
- [ ] B2. Create the Supabase project, run `supabase/schema.sql`, and deploy the simulation. *Done when a link made on one device can be claimed on another.*
- [ ] B3. Test in MetaMask and Rabby, on desktop and phone.
- [ ] B4. Add rate limiting to the routes in `src/app/api`.

## Phase 3: real money (Jan 3 – 8)

**Dev A**
- [ ] A5. Real deposit, payout and claim on BNB Chain, with a small amount.
- [ ] A6. Real claim delivered to Base or Arbitrum.
- [ ] A7. Test failures: closing the tab mid-claim, claiming twice, an expired quote, a refund.
- [ ] A8. Approve only the deposit amount instead of an unlimited amount (`deposit` in `src/lib/engine/live.ts`).

**Dev B**
- [ ] B5. Have 3 people who don't use crypto privacy tools claim a payout. Time them and note where they get stuck.
- [ ] B6. Fix what they struggled with.
- [ ] B7. Give payouts stuck on "Not funded" a clear explanation and a next step.
- [ ] B8. Draft the video script and the X post.

**Go/no-go, January 6, both:** if AnomaPay access has not arrived, submit the labelled simulation. Dev A then helps with the video and explaining the privacy model.

## Phase 4: submit (Jan 9 – 13)

**Dev A**
- [ ] A9. Switch the hosted app to live mode and repeat A5 and A6 there.
- [ ] A10. Update the README's "Who can see what" and "Going live" sections to match reality.

**Dev B**
- [ ] B9. Record the video: problem, send, claim on another chain, what the explorer shows.
- [ ] B10. Publish the X post and submit all four links on HackQuest: code, website, X post, video.

**Both:** review the submission together before sending it.

## Working together

| Dev A's files | Dev B's files |
|---|---|
| `src/lib/engine/`, `src/lib/anoma/`, `src/app/api/route/` | `src/components/`, `src/app/` (except `api/route`), `src/lib/server/`, `supabase/` |

- Agree before changing shared files: `src/lib/engine/types.ts`, `src/lib/link.ts`, `src/lib/payouts.ts`.
- Start each task from an up-to-date `main`, on its own branch, such as `a3-real-api`. The other developer reviews it before merging.
- Run `npm test` and `npm run build` before asking for a review.
- Never commit `.env.local`, and never paste a funded claim link in a public chat or issue.
