# Database Design — Prowider

PostgreSQL, managed by Prisma 7 (`backend/prisma/schema.prisma`, committed migration `20261222073613_init`). All identifiers are `cuid()` text PKs; all timestamps are `TIMESTAMP(3)` (UTC). Quota windows are computed in UTC (`monthStartUTC`) so behaviour is identical on every machine/instance.

## ER diagram

```mermaid
erDiagram
    Service ||--o{ Enquiry : "receives enquiry for"
    Service ||--o{ ProviderService : "offered through"
    Provider ||--o{ ProviderService : "offers"
    Provider ||--o{ LeadAssignment : "receives"
    Enquiry ||--o{ LeadAssignment : "distributed as"
    Provider ||--o{ Payment : "pays for"
    Payment ||--o{ WebhookEvent : "confirmed by"

    Service {
        string id PK
        string code UK "SERVICE_1..3"
        string name
    }
    Provider {
        string id PK
        string code UK "PROVIDER_1..8"
        boolean isActive
        int monthlyQuota "default 10"
        datetime quotaResetAt "quota counting boundary"
        string subscriptionStatus "NONE | ACTIVE"
    }
    ProviderService {
        string providerId PK,FK
        string serviceId PK,FK
    }
    Enquiry {
        string id PK
        string mobileNumber
        string serviceId FK
        string status "RECEIVED | ALLOCATED | PENDING_ALLOCATION"
        string pendingReason
    }
    LeadAssignment {
        string id PK
        string enquiryId FK
        string providerId FK
        string notificationStatus "PENDING | SENT | FAILED"
        string notificationError
        int notificationAttempts
    }
    RotationCursor {
        string poolKey PK "ROT_S1 | ROT_S2 | ROT_S3"
        int cursor
    }
    Payment {
        string id PK
        string providerId FK
        int amountCents
        string status "PENDING | SUCCEEDED | FAILED"
        string failureReason
    }
    WebhookEvent {
        string id PK
        string eventId UK "gateway event id, null when untrusted"
        string claimedEventId
        string outcome
        boolean signatureValid
    }
    AppSetting {
        string key PK
        string value
    }
```

## Tables

### `services` — catalogue of the three sellable services
`id`, `code` (**unique**), `name`, `description?`, `createdAt`. The unique `code` is the stable business key used by allocation rules, the seed upserts and API request bodies — rules never depend on generated ids.

### `providers` — the eight lead receivers
`id`, `code` (**unique**), `name`, `email` (notification target), `isActive`, `monthlyQuota` (default 10), `subscriptionStatus` (`NONE|ACTIVE`), **`quotaResetAt`** (default now), `createdAt`.

### `provider_services` — which provider offers which service
Composite PK `(providerId, serviceId)`: Providers 1–4 → Services 1+3, Providers 5–8 → Services 2+3 (seeded). The composite key makes the mapping inherently duplicate-free.

### `enquiries` — customer submissions
`id`, `customerName`, `mobileNumber`, `city`, `serviceId` (FK → services), `description`, `status`, `pendingReason?`, `createdAt`, `updatedAt`.

- **`@@unique([mobileNumber, serviceId])` → duplicate prevention at the DB level.** The API can never race past it: two concurrent submissions of the same mobile+service both hit the constraint, the loser gets Prisma `P2002` and is reported as `409 duplicate_enquiry`. The same mobile number remains free to submit *other* services because the key includes `serviceId`.
- `status` (`RECEIVED → ALLOCATED | PENDING_ALLOCATION`) plus `pendingReason` records *why* an enquiry could not be distributed (mandatory provider inactive/exhausted, pool too small).

### `lead_assignments` — the distribution result (exactly 3 rows per allocated enquiry)
`id`, `enquiryId`, `providerId`, `notificationStatus` (`PENDING|SENT|FAILED`), `notificationError?`, `notificationAttempts`, `notifiedAt?`, `createdAt`.

- **`@@unique([enquiryId, providerId])` → no duplicate assignments.** Second line of defence behind the transaction: even a bug or a retry path that tried to insert the same provider twice would be rejected by the DB.
- `notification*` columns make e-mail delivery observable and retryable on the row itself — failures never lose the lead.

### `rotation_cursors` — persistent fair-rotation state
`poolKey` (PK: `ROT_S1`, `ROT_S2`, `ROT_S3`), `cursor`, `updatedAt`. One row per rotating pool, seeded at 0. Because the cursor lives in the table (not in process memory), rotation continues exactly where it left off after restarts, deploys, or across multiple serverless instances.

### `payments` — subscription payment ledger
`id`, `providerId` (FK), `amountCents`, `currency` (default `usd`), `status` (`PENDING|SUCCEEDED|FAILED`), `failureReason?`, timestamps. Created `PENDING` by `POST /api/subscribe`; only a signed webhook moves it to `SUCCEEDED`/`FAILED`.

### `webhook_events` — full webhook delivery audit trail
`id`, **`eventId?` (unique)**, `claimedEventId?`, `type`, `paymentId?`, `signatureValid`, `outcome`, `raw?`, `receivedAt`.

- **`eventId` unique → idempotent webhooks.** Processing inserts the event row inside the same transaction as the payment/quota update; a duplicate delivery of the same gateway `eventId` either pre-detects the row or loses the insert race (`P2002`) and is acknowledged with `duplicate: true` and **zero side effects**. The column is nullable so untrusted deliveries (rejected signature) can be recorded with `eventId = NULL` without ever colliding with a real event.
- `outcome` records what happened to the delivery: `PROCESSED | REJECTED_SIGNATURE | MALFORMED | UNKNOWN_PAYMENT | ALREADY_SETTLED` are written by the handler (the schema also reserves `DUPLICATE` and `FAILED_PAYMENT`; duplicates are acknowledged as responses without inserting a second row — the original row is the record). `raw`/`claimedEventId` are truncated copies for forensics of untrusted input.

### `app_settings` — reserved key/value store
`key` (PK), `value`, `updatedAt`. Defined for operational flags so that any future state lives in the DB rather than memory; currently no code path reads or writes it (all runtime state — cursors, quotas, events — already lives in the tables above).

## Enums

| Enum | Values | Meaning |
|---|---|---|
| `EnquiryStatus` | `RECEIVED`, `ALLOCATED`, `PENDING_ALLOCATION` | lifecycle of a submission |
| `NotificationStatus` | `PENDING`, `SENT`, `FAILED` | e-mail delivery state per assignment |
| `PaymentStatus` | `PENDING`, `SUCCEEDED`, `FAILED` | payment lifecycle |
| `SubscriptionStatus` | `NONE`, `ACTIVE` | provider subscription after a successful payment |

## Constraints & indexes — why each exists

| Object | Type | Purpose |
|---|---|---|
| `services_code_key`, `providers_code_key` | unique | stable business keys for rules, seed upserts, API input |
| `enquiries_mobileNumber_serviceId_key` | unique | **duplicate rule enforced by PostgreSQL**, race-proof |
| `lead_assignments_enquiryId_providerId_key` | unique | a provider can never receive the same lead twice |
| `webhook_events_eventId_key` | unique | **webhook idempotency** (and the `P2002` duplicate race path) |
| `enquiries_serviceId_createdAt_idx` | index | per-service enquiry listings ordered by time |
| `enquiries_status_createdAt_idx` | index | pending-allocation queue scans (retry takes newest first) |
| `lead_assignments_providerId_createdAt_idx` | index | per-provider lead lists **and** the monthly quota count (`providerId = ? AND createdAt >= boundary`) |
| `lead_assignments_notificationStatus_idx` | index | retry scans for `FAILED` / stale `PENDING` notifications |
| `payments_providerId_status_idx`, `payments_createdAt_idx` | index | payment history filters and newest-first ordering |
| `webhook_events_receivedAt_idx` | index | event-history panel ordering |

### The `quotaResetAt` boundary (monthly quota + payment-based reset)

A provider's **used** quota is counted, everywhere (allocation engine and dashboard), as:

```
used = #{ assignments : createdAt >= max( monthStartUTC(now), provider.quotaResetAt ) }
```

- **Monthly reset for free:** as the month rolls over, `monthStartUTC` moves forward, so old assignments stop counting — no job, no counter mutation, and it works across restarts/instances because the boundary is derived from the clock plus stored state.
- **Payment-based reset:** a processed `payment.succeeded` webhook sets `quotaResetAt = now()` inside its transaction. All assignments created before that instant drop out of the count, so the effective quota returns to 10 immediately — the assignment rows themselves are never rewritten or deleted, preserving history. `used` is clamped at `remaining = max(0, monthlyQuota - used)` in the read layer.

## FK cascade behaviour

| Relationship | On delete | Why |
|---|---|---|
| `provider_services.providerId` / `.serviceId` | **CASCADE** | pure mapping rows — follow their parents |
| `enquiries.serviceId` | **RESTRICT** | never orphan/dangle enquiries by deleting a service that has history |
| `lead_assignments.enquiryId`, `.providerId` | **CASCADE** | a lead's assignments exist only with the lead/provider |
| `payments.providerId` | **RESTRICT** | the payment ledger must not silently disappear |
| `webhook_events.paymentId` | **SET NULL** | keep the delivery audit trail even if a payment row is removed |
