# Webhook Security — Payment Events

Implementation: `backend/src/lib/webhook.ts` (`processPaymentWebhook`), routes in `backend/src/routes/webhooks.ts`. The Express app captures the raw request bytes via `express.json({ verify })`, so signatures are computed over exactly what was sent — never over a re-serialised object.

## HMAC-SHA256 signature scheme

- **Header:** `x-prowider-signature: sha256=<64-hex>`, matched against `/^sha256=([a-fA-F0-9]{64})$/`.
- **Payload:** `HMAC-SHA256(rawBody, WEBHOOK_SECRET)` hex-encoded — computed by the payment gateway over the **raw body** (the exact bytes on the wire). Re-serialising JSON before hashing would break verification, which is why the raw buffer is retained.
- **Comparison:** `timingSafeEqual` on the decoded buffers, with an explicit length check first — constant-time, no early-exit leak of the expected digest.
- **Failure:** `401 { "error": "Invalid webhook signature" }`, and the delivery is recorded (see below). If `WEBHOOK_SECRET` is not configured, the endpoint fails closed with `503`.

Signing a request locally (see [API.md](API.md) for the full curl):

```bash
SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | awk '{print $NF}')"
```

## Why the frontend can never activate a subscription itself

Activation is only reachable through the signed webhook path:

- `POST /api/subscribe` creates a payment with `status: PENDING` and **nothing else** — it never touches `Provider.subscriptionStatus` or `Provider.quotaResetAt`.
- The only code in the codebase that writes `subscriptionStatus: "ACTIVE"` or moves `quotaResetAt` forward is `processPaymentWebhook` *after* signature verification succeeds.
- Verifying the signature requires `WEBHOOK_SECRET`, which lives only in the backend environment — the browser bundle (`NEXT_PUBLIC_*`) never contains it, and CORS/`x-test-token` gates do not substitute for it.

So a caller of the public API — including the frontend — can at worst create `PENDING` payment records; quota resets and subscription activation require forging an HMAC the server can validate.

## eventId idempotency (DB unique constraint + transaction)

Every valid delivery carries a gateway-unique `eventId`. Processing runs in **one transaction** that:

1. checks `webhook_events` for an existing row with that `eventId` → returns `duplicate: true` with no side effects;
2. otherwise performs the payment/provider updates **and inserts the event row in the same transaction**;
3. if two concurrent deliveries race, the loser violates `UNIQUE(event_id)` → Prisma `P2002` is caught and reported as a `200` duplicate.

Either way a given `eventId` has exactly one set of side effects: a duplicate delivery is acknowledged (`received: true, processed: false, duplicate: true`) but never re-processes payment state or re-resets quota. The column is nullable so untrusted rows (below) never collide with real event ids.

## Already-settled guard — quota cannot reset twice for one payment

Before acting, the handler loads the payment: if it is already `SUCCEEDED` (or already `FAILED` on the failed endpoint), it records the delivery with outcome `ALREADY_SETTLED` and returns `200 { alreadySettled: true }` **without touching the provider**. This guards even the case where the *same* payment arrives under a *different* `eventId` (gateway re-issuing ids) — a second `quotaResetAt = now()` for the same money would silently wipe the provider's current-month usage, so the guard exists precisely where `eventId` dedup cannot help.

## Rejected / invalid signature recording

A failed signature is still logged, with trust boundaries respected:

- row created with `signatureValid: false`, `outcome: "REJECTED_SIGNATURE"`;
- `eventId` is set to **`null`** — the claimed id comes from untrusted input and must not be able to collide with (or block) a genuine event;
- `claimedEventId` keeps the attacker-supplied id (truncated to 200 chars) and `raw` keeps the first 2000 bytes, for forensics;
- the write itself is best-effort (`.catch(() => undefined)`) — history must never turn a 401 into a 500.

Other recorded outcomes: `MALFORMED` (bad JSON or wrong `type`/shape, 400), `UNKNOWN_PAYMENT` (`data.paymentId` not found, 404), `ALREADY_SETTLED`, `PROCESSED`.

## Failed payment handling

`POST /api/webhook/payment-failed` (same signature rules, `type: "payment.failed"`):

- marks the payment `FAILED` with `failureReason` taken from `data.reason` (truncated to 500 chars, default `"Payment declined by gateway"`);
- **never touches the provider** — no subscription change, no quota reset;
- a repeat failure for an already-`FAILED` payment is `ALREADY_SETTLED`, not an error;
- records the event with `outcome: PROCESSED` (the payment-state transition happened) — the summary line distinguishes `paymentStatus: "FAILED"` in the response body.

## Request lifecycle (summary)

1. Gateway POSTs the raw JSON body with `x-prowider-signature: sha256=<hex>`.
2. Signature verified (timing-safe) → else `401` + `REJECTED_SIGNATURE` row (`eventId: null`).
3. Payload shape/type validated → else `400` + `MALFORMED` row.
4. Inside one transaction: `eventId` dedup → payment lookup → already-settled guard → state transition (`SUCCEEDED`+`quotaResetAt`/`FAILED`) → `PROCESSED` event row.
5. Duplicate race on the unique index → caught as `P2002` → `200 { duplicate: true }`.

Every step's outcome is inspectable via `GET /api/test/status` (`webhookEvents`), and provider-side effects via `GET /api/providers` (`quotaResetAt` boundary reflected in `used`/`remaining`).

## Payment event history

Everything lands in `webhook_events`, surfaced by `GET /api/test/status`:

| `outcome` | Meaning |
|---|---|
| `PROCESSED` | signature valid, side effects applied (success or failure transition) |
| `ALREADY_SETTLED` | valid delivery, but payment already settled — no side effects |
| `UNKNOWN_PAYMENT` | valid signature, unknown `paymentId` (404) |
| `MALFORMED` | valid signature, unusable payload (400) |
| `REJECTED_SIGNATURE` | `signatureValid: false`, `eventId: null` (401) |
| `FAILED_PAYMENT` | reserved in the schema's outcome vocabulary for gateway-side failure reporting |

Duplicate deliveries are **not** re-recorded: the original row for that `eventId` already is the history entry, and the duplicate is acknowledged as such. `GET /api/subscribe` (payment ledger) plus this event table give a complete audit: which money event arrived, whether its signature was trusted, and exactly what changed because of it.

The test panel proves each property end-to-end: *Test invalid signature* → 401 + `bad sig` row; *Trigger duplicate webhook* → second delivery `duplicate: true`; *Simulate successful payment* → `quotaReset: true`; *Simulate failed payment* → payment `FAILED`, quota unchanged.
