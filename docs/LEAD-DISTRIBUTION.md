# Lead Distribution — Allocation Engine

Core logic: `backend/src/lib/allocation.ts` (runs inside the caller's transaction), rules in `backend/src/lib/constants.ts`, orchestration in `backend/src/lib/enquiries.ts`. The same engine runs on initial submission, on `POST /api/test/retry`, and under the concurrent batch of the test panel — there is exactly one allocation code path.

## Allocation rules

| Service | Mandatory (always) | Rotating pool | Take | Per lead |
|---|---|---|---|---|
| `SERVICE_1` | Provider 1 | {2, 3, 4} | 2 | 3 providers |
| `SERVICE_2` | Provider 5 | {6, 7, 8} | 2 | 3 providers |
| `SERVICE_3` | Providers 1, 4 | {2, 3, 5, 6, 7, 8} | 1 | 3 providers |

Pool key per service: `ROT_S1` / `ROT_S2` / `ROT_S3`. Every rule yields **exactly 3 providers** (mandatory + take). Quota: 10 leads/provider/month; eligibility = `isActive && used < monthlyQuota`.

## Step-by-step algorithm

`allocateEnquiry(tx, enquiryId, serviceCode)` — called inside the transaction that created the enquiry (or inside a fresh transaction when retrying):

1. **Lock candidate providers, sorted by code.** Candidates = `set(mandatory ∪ rotating)` sorted ascending (`PROVIDER_1 < PROVIDER_2 < …`); each row is fetched with `SELECT … FROM providers WHERE code = $1 FOR UPDATE`. Missing rows are skipped (the mandatory check later reports them).
2. **Count monthly usage per locked provider.** `monthStart = monthStartUTC()`; assignments with `createdAt >= max(monthStart, provider.quotaResetAt)` count against the quota (see [DATABASE-DESIGN](DATABASE-DESIGN.md) for the boundary mechanism). Usage is computed *after* the locks are held, so no transaction can observe stale counts.
3. **Mandatory check — all-or-nothing.** For each mandatory provider: missing → `PENDING_ALLOCATION` ("missing from the database"); `!isActive` → `PENDING_ALLOCATION` (reason names the provider); quota exhausted → `PENDING_ALLOCATION` (reason shows `n/n`). Any failure returns **before** a single assignment row is written — a lead is never partially allocated.
4. **Rotate the cursor.** `SELECT cursor FROM rotation_cursors WHERE poolKey = $1 FOR UPDATE` (locked *after* provider rows — see below). `start = cursor mod pool.length`. Walk the pool from `start`, picking providers that pass eligibility until `take` are selected. If fewer than `take` are eligible → `PENDING_ALLOCATION` with the reason and the currently-eligible list.
5. **Advance the cursor** to `(start + examined) mod pool.length` — the position after the last pool slot inspected, so the next lead starts where this one stopped (fair round-robin; skipped/exhausted providers are not endlessly re-picked in the same cycle).
6. **Insert assignments + commit.** `createMany` of exactly `mandatory + selected` rows (3 per lead) and set `enquiry.status = ALLOCATED`, in the same transaction. `UNIQUE(enquiryId, providerId)` is the backstop against duplicates.

The whole enquiry insert + allocation is **one transaction** (`timeout 20 s, maxWait 10 s` in `enquiries.ts`): there is no state in which an enquiry exists with half of its providers.

## Why sorted lock order prevents deadlocks

Every allocation transaction acquires row locks in the **same global order**: candidate provider codes sorted ascending, and only afterwards the rotation-cursor row. Two concurrent transactions that need overlapping providers therefore queue on the first contested row instead of forming a cycle — classic *resource-ordering* deadlock avoidance (T1 holds P1→wants P2; T2 waits at P1 rather than holding P2→wants P1). PostgreSQL would otherwise abort one transaction with SQLSTATE `40P01`; with sorted acquisition, one simply waits. The cursor row is locked last and always after providers, preserving the same total order in every code path (initial submission and retry both call `allocateEnquiry`).

The locks also serialise the quota check itself: while T1 holds `PROVIDER_1 FOR UPDATE`, T2 cannot re-check Provider 1's quota until T1 commits, so two transactions can never both pass the check against the same last remaining slot.

## How rotation persists across restarts

Rotation state is not in memory — it is the `rotation_cursors` row, locked `FOR UPDATE` and updated inside the allocation transaction. Restarting the server, deploying, or running multiple instances changes nothing: the next allocation reads the committed cursor. The seed (`prisma/seed.ts`) upserts the three cursors at 0 (idempotent, safe to re-run), so a fresh database is immediately consistent.

## Worked example — Service 1, quota edge

Ten Service 1 leads arrive in sequence. Provider 1 is mandatory, so it takes all ten (10/10 used); Providers 2–4 rotate `2,3 → 4,2 → 3,4 → …` as the `ROT_S1` cursor advances two slots per lead. On the eleventh lead:

1. Provider 1 is locked and found at `10/10` → mandatory check fails → `PENDING_ALLOCATION` with reason *"Mandatory provider Provider 1 (PROVIDER_1) has exhausted its monthly quota (10/10)."* — even though Providers 2–4 still have capacity (no partial allocation).
2. A successful payment webhook for Provider 1 moves `quotaResetAt` forward; `POST /api/test/retry { "type": "allocations" }` re-runs the engine, Provider 1 now shows `0/10`, and the enquiry allocates to exactly 3 providers.

## Pending allocation & retry

When rules cannot be satisfied (mandatory provider inactive/exhausted/missing, or too few eligible rotating providers), the enquiry is committed as `PENDING_ALLOCATION` with a human-readable `pendingReason`, and the API returns `201` with `status: "PENDING_ALLOCATION"` — the customer's enquiry is never lost.

`POST /api/test/retry { "type": "allocations" }` (or `"all"`) re-runs the pipeline:

- takes up to 100 pending enquiries (newest first, `enquiries_status_createdAt_idx`),
- runs `allocateEnquiry` again in a fresh transaction — same locks, same rules, now possibly eligible,
- on success: sets `ALLOCATED`, then notifies **only assignments whose `notificationStatus` is still `PENDING`**,
- on failure: refreshes `pendingReason`.

Because allocation inserts rows only on success and the unique `(enquiryId, providerId)` constraint guards the table, retries can never duplicate assignments.

## Concurrency guarantees (20 simultaneous submissions)

`POST /api/test/generate-leads { "count": 20 }` fires 20 `createEnquiry` calls with `Promise.allSettled` against the real pipeline. Guarantees:

| Concern | Mechanism | Observable result |
|---|---|---|
| No lost/duplicated enquiries | single transaction per submission | `created + duplicates == requested` (errors = 0) |
| Duplicate mobile+service under load | `UNIQUE(mobileNumber, serviceId)` + `P2002` → 409 | the last quarter of the batch (deliberate repeats) reports `duplicates rejected` |
| Never >10 leads/month per provider | `FOR UPDATE` on provider rows serialises the quota check | `byProvider` counts never exceed quota |
| Never partial leads | all-or-nothing mandatory check + single transaction | `pendingAllocation` rows always have a reason; 0 assignments for them |
| No deadlocks | sorted lock acquisition (providers → cursor) | `errors = 0` in the batch result |
| Fair distribution | persistent cursor advanced under lock | `byProvider` spread follows rotation, not "whoever asked first" |

## Notification flow after commit & retry safety

Notifications are **best-effort and strictly after commit** (`enquiries.ts` phase 2): the lead is already durable, so a crashed process or an SMTP outage can never lose or roll back a lead.

1. For each of the 3 assignments: `sendProviderNotification` → Resend HTTP API when `RESEND_API_KEY` is set, otherwise a simulated success (`simulated: true`); `forceNotificationFailure` (test tools / `?forceNotificationFailure=1`) forces a failure.
2. `recordNotificationOutcome` writes the result **on the assignment row**: `SENT` (with `notifiedAt`) or `FAILED` (with `notificationError`), incrementing `notificationAttempts`.
3. The 201 response includes the per-provider `notifications` array so the caller sees delivery state immediately.

`POST /api/test/retry { "type": "notifications" }` re-sends for assignments that are `FAILED` or stuck `PENDING` for >30 s (up to 100), without the force-failure flag. It only **updates** rows (`notificationStatus`, error, attempts) — assignments are never re-created, so retrying is idempotent with respect to lead distribution. Failed attempts stay visible in the dashboard (`notificationStatus: FAILED` + error) until a retry succeeds.
