# API Reference — Prowider

Base URL (local): `http://localhost:4000`. All responses are JSON. Authentication comes in three flavours:

| Kind | Used by | Mechanism |
|---|---|---|
| Public | enquiries, providers, events, subscribe, health | none |
| Test token | every `/api/test/*` route | header `x-test-token: <TEST_TOOLS_TOKEN>` (401 invalid, 503 unset) |
| Signed webhook | `/api/webhook/*` | header `x-prowider-signature: sha256=<hex>` over the raw body (401 invalid, 503 unset) |

Unknown paths return `404 { "error": "Not found", "path": "..." }`; unhandled errors return `500 { "error": "Internal server error" }`.

**Routes:** `GET /api/health` · `POST /api/enquiries` · `GET /api/providers` · `GET /api/providers/:id/leads` · `GET /api/events/leads` (SSE) · `POST`/`GET /api/subscribe` · `POST /api/webhook/payment-success|payment-failed` (HMAC-signed) · `POST /api/test/{generate-leads,payments,retry,toggle}` and `GET /api/test/status` (`x-test-token`).

---

## GET /api/health

`GET /api/health` → `200 { "ok": true, "service": "prowider-api", "time": "2026-12-22T12:00:00.000Z" }`.

## POST /api/enquiries

Public customer submission. Validates → inserts → allocates → notifies (all but the notify step inside one transaction).

**Request**

```json
{
  "customerName": "Aisha Khan",
  "mobileNumber": "+91 98765 43210",
  "city": "Mumbai",
  "serviceCode": "SERVICE_1",
  "description": "Need a plumber for a kitchen sink leak this weekend."
}
```

Validation (Zod): `customerName` 2–120 chars; `mobileNumber` normalised (strips spaces/dashes/parens and `+91`/`91` prefix) and must be exactly 10 digits; `city` 2–80; `serviceCode` one of `SERVICE_1|SERVICE_2|SERVICE_3`; `description` 10–2000. Test hook: `?forceNotificationFailure=1` forces e-mail failures for this submission.

| Status | Meaning |
|---|---|
| 201 | Enquiry saved — `ALLOCATED` or `PENDING_ALLOCATION` (see below) |
| 400 | `validation_error` |
| 409 | `duplicate_enquiry` — same mobile + same service already exists |

```jsonc
// 201 — ALLOCATED (exactly 3 providers)
{ "status": "ALLOCATED",
  "enquiry": { "id": "clx...", "customerName": "Aisha Khan", "mobileNumber": "9876543210",
    "city": "Mumbai", "description": "Need a plumber ...", "status": "ALLOCATED",
    "pendingReason": null, "createdAt": "2026-12-22T12:00:00.000Z",
    "service": { "code": "SERVICE_1", "name": "Service 1" } },
  "assignedProviders": [
    { "id": "clx...", "code": "PROVIDER_1", "name": "Provider 1" },
    { "id": "clx...", "code": "PROVIDER_3", "name": "Provider 3" },
    { "id": "clx...", "code": "PROVIDER_2", "name": "Provider 2" } ],
  "notifications": [
    { "providerId": "clx...", "providerCode": "PROVIDER_1", "providerName": "Provider 1",
      "ok": true, "error": null, "simulated": true } ] }

// 201 — PENDING_ALLOCATION (mandatory provider inactive/exhausted, or pool too small;
// never a partial allocation — assignedProviders is omitted)
{ "status": "PENDING_ALLOCATION",
  "enquiry": { "id": "clx...", "status": "PENDING_ALLOCATION",
    "pendingReason": "Mandatory provider Provider 1 (PROVIDER_1) is inactive.", "...": "..." },
  "message": "Your enquiry was saved, but no providers are currently eligible. It is queued for allocation." }

// 409
{ "error": "duplicate_enquiry",
  "message": "This mobile number has already submitted an enquiry for this service. The same number can still submit enquiries for other services." }

// 400
{ "error": "validation_error",
  "issues": [ { "path": "mobileNumber", "message": "Mobile number must be exactly 10 digits" } ] }
```

## GET /api/providers

All eight providers with quota usage (dashboard source). `used` counts assignments with `createdAt >= max(monthStart UTC, quotaResetAt)`.

```jsonc
// 200
{ "providers": [ {
  "id": "clx...", "code": "PROVIDER_1", "name": "Provider 1", "email": "provider1@prowider.test",
  "isActive": true, "monthlyQuota": 10, "subscriptionStatus": "ACTIVE",
  "services": [ { "code": "SERVICE_1", "name": "Service 1" }, { "code": "SERVICE_3", "name": "Service 3" } ],
  "used": 4, "remaining": 6, "totalAssigned": 17, "lastAssignedAt": "2026-12-22T11:58:00.000Z"
} ] }
```

## GET /api/providers/:id/leads

Query params: `search` (case-insensitive substring over name/mobile/city/description), `service` (service code), `page` (≥1, default 1), `pageSize` (default 5, clamped 1–50).

```jsonc
// 200
{ "total": 17, "page": 1, "pageSize": 5, "totalPages": 4,
  "leads": [ {
    "id": "clx...", "enquiryId": "clx...", "customerName": "Aisha Khan",
    "mobileNumber": "9876543210", "city": "Mumbai",
    "serviceCode": "SERVICE_1", "serviceName": "Service 1",
    "description": "Need a plumber ...", "receivedAt": "2026-12-22T12:00:00.000Z",
    "notificationStatus": "SENT", "notificationError": null, "notificationAttempts": 1
  } ] }

// 404 — { "error": "Provider not found" }
```

## GET /api/events/leads (SSE)

Server-Sent Events stream (`Content-Type: text/event-stream`, no-cache). The server polls the DB every **2.5 s** and writes a frame only when the snapshot changed; otherwise `: keep-alive`. A `: ping <ts>` heartbeat fires every 15 s.

```
data: {"providers":[{"id":"clx...","code":"PROVIDER_1","name":"Provider 1","isActive":true,
  "subscriptionStatus":"ACTIVE","used":5,"remaining":5,"totalAssigned":18,
  "lastAssignedAt":"2026-12-22T12:01:00.000Z"}],"pendingAllocations":1,
  "failedNotifications":0,"totalLeads":42}

: keep-alive        (no change)        : ping 1766414460000   (every 15 s)
```

## POST /api/subscribe

Creates a **PENDING** payment only — activation happens exclusively inside the signed success webhook.

```jsonc
// request (providerCode OR providerId required; amountCents default 4900, max 1_000_000)
{ "providerCode": "PROVIDER_1", "amountCents": 4900 }

// 201
{ "payment": { "id": "clx...", "providerCode": "PROVIDER_1", "providerName": "Provider 1",
  "amountCents": 4900, "currency": "usd", "status": "PENDING",
  "createdAt": "2026-12-22T12:00:00.000Z" },
  "message": "Payment created. It activates only after a signed payment-success webhook is received." }

// 400 { "error": "providerCode or providerId is required" }   ·   404 { "error": "Provider not found" }
```

## GET /api/subscribe

Payment history, newest first, max 50. Optional `?providerCode=PROVIDER_1` filter.

```jsonc
// 200
{ "payments": [ { "id": "clx...", "providerCode": "PROVIDER_1", "providerName": "Provider 1",
  "amountCents": 4900, "currency": "usd", "status": "SUCCEEDED",
  "failureReason": null, "createdAt": "...", "updatedAt": "..." } ] }
```

## POST /api/webhook/payment-success · POST /api/webhook/payment-failed

Both require header **`x-prowider-signature: sha256=<64-hex>`** = `HMAC-SHA256(rawBody, WEBHOOK_SECRET)` over the exact bytes sent, compared timing-safely. `type` must match the endpoint: `payment.succeeded` / `payment.failed`.

```jsonc
// request body
{ "eventId": "evt_550e8400-e29b-41d4-a716-446655440000", "type": "payment.succeeded",
  "data": { "paymentId": "clx...", "providerId": "clx...", "amountCents": 4900 } }
```

| Status | Body | When |
|---|---|---|
| 200 | `{ "received": true, "processed": true, "paymentId": "...", "providerCode": "PROVIDER_1", "subscription": "ACTIVE", "quotaReset": true }` | success processed (payment → SUCCEEDED, subscription ACTIVE, `quotaResetAt` moved forward) |
| 200 | `{ "received": true, "processed": true, "paymentId": "...", "paymentStatus": "FAILED" }` | failed processed (quota untouched) |
| 200 | `{ "received": true, "processed": false, "duplicate": true, "message": "Event already processed" }` | `eventId` already processed (also returned when a concurrent duplicate loses the unique-constraint race) |
| 200 | `{ "received": true, "processed": false, "alreadySettled": true, "message": "Payment already settled" }` | payment already SUCCEEDED (or already FAILED on the failed endpoint) under a new `eventId` — quota never resets twice |
| 400 | `{ "error": "Malformed JSON payload" }` or `{ "error": "Invalid payload: expected { eventId, type: \"payment.succeeded\", data: { paymentId } }" }` | bad JSON / wrong shape or type |
| 401 | `{ "error": "Invalid webhook signature" }` | missing/malformed/wrong signature (recorded with `signatureValid: false`) |
| 404 | `{ "received": false, "error": "Unknown payment id" }` | `data.paymentId` not in DB |
| 503 | `{ "error": "WEBHOOK_SECRET is not configured on the server." }` | secret missing |

### curl example (computing the signature with openssl)

```bash
WEBHOOK_SECRET='dev_webhook_secret_change_me_123'
PAYMENT_ID='<id from POST /api/subscribe>'

BODY=$(printf '{"eventId":"evt_demo_%s","type":"payment.succeeded","data":{"paymentId":"%s"}}' \
  "$(date +%s)" "$PAYMENT_ID")

SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | awk '{print $NF}')"

curl -sS -X POST http://localhost:4000/api/webhook/payment-success \
  -H 'Content-Type: application/json' \
  -H "x-prowider-signature: $SIG" \
  --data-raw "$BODY"
```

`printf '%s'` matters: the signature covers the raw body **exactly** — no trailing newline may be added to what you sign and send.

---

## Test API (all require `x-test-token`)

Local default: `dev_test_tools_token_change_me`. Missing header/mismatch → `401 { "error": "Invalid or missing test tools token." }`; `TEST_TOOLS_TOKEN` unset → `503`.

### POST /api/test/generate-leads

```jsonc
// request: { "count": 20, "serviceCode": "SERVICE_1", "forceNotificationFailure": false }
// count: 1–50 (default 1). Last quarter of the batch repeats earlier mobile+service pairs → must 409.
// 200
{ "requested": 20, "created": 15, "duplicates": 5, "pendingAllocation": 0, "errors": 0,
  "notificationsFailed": 0, "durationMs": 412,
  "byProvider": { "PROVIDER_1": 9, "PROVIDER_2": 8, "PROVIDER_3": 7 },
  "pendingReasons": [], "failures": [] }
```

### POST /api/test/payments

```jsonc
// request: { "mode": "success" | "failed" | "duplicate" | "invalid-signature", "providerCode": "PROVIDER_1" }
// Creates a fresh PENDING payment each call, then delivers a correctly signed event
// (invalid-signature deliberately signs with a wrong secret).
// 200 (success)
{ "mode": "success", "paymentId": "clx...", "providerCode": "PROVIDER_1",
  "result": { "status": 200, "body": { "received": true, "processed": true, "quotaReset": true, "...": "..." } } }
// duplicate → { firstDelivery, secondDelivery, "passed": true }  (2nd must be duplicate:true)
// invalid-signature → { "result": { "status": 401, ... }, "passed": true }
// 404 unknown provider · 503 WEBHOOK_SECRET unset
```

### GET /api/test/status

```jsonc
// 200 — everything the panel renders
{ "providers": [ /* ProviderSummary[] as GET /api/providers */ ],
  "pendingAllocations": [ { "id": "...", "customerName": "...", "mobileNumber": "...",
     "city": "...", "serviceCode": "SERVICE_1", "reason": "...", "createdAt": "..." } ],
  "failedNotifications": [ { "id": "...", "providerCode": "...", "providerName": "...",
     "customerName": "...", "mobileNumber": "...", "serviceCode": "...",
     "error": "...", "attempts": 2, "createdAt": "..." } ],
  "payments": [ { "id": "...", "providerCode": "...", "amountCents": 4900,
     "status": "SUCCEEDED", "failureReason": null, "createdAt": "..." } ],
  "webhookEvents": [ { "id": "...", "eventId": "evt_...", "claimedEventId": null,
     "type": "payment.succeeded", "signatureValid": true, "outcome": "PROCESSED", "receivedAt": "..." } ],
  "rotationCursors": [ { "poolKey": "ROT_S1", "cursor": 2, "updatedAt": "..." } ],
  "counts": { "enquiries": 42, "assignments": 126 } }
```

### POST /api/test/retry

```jsonc
// request: { "type": "notifications" | "allocations" | "all", "id"?: "..." }   (default "all")
// Optional `id` retries a single failed notification assignment or pending enquiry.
// 200 — updates existing rows only; never creates duplicate assignments
{ "notifications": { "attempted": 2, "recovered": 2, "stillFailing": 0,
    "details": [ { "assignmentId": "...", "providerCode": "PROVIDER_2", "ok": true, "error": null } ] },
  "allocations":   { "attempted": 1, "allocated": 1, "stillPending": 0,
    "details": [ { "enquiryId": "...", "status": "ALLOCATED" } ] } }
```

### POST /api/test/toggle

```jsonc
// request: { "providerCode": "PROVIDER_1", "isActive": false }
// 200
{ "providerCode": "PROVIDER_1", "isActive": false,
  "message": "Provider 1 is now INACTIVE." }
// 404 { "error": "Unknown provider \"PROVIDER_1\"" }
```
