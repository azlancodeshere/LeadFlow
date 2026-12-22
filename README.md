# Prowider — Lead Generation & Automatic Distribution

Prowider is a lead-generation platform that accepts customer enquiries and distributes each lead to **exactly three eligible service providers** using mandatory + rotating allocation rules, monthly quotas, and database-level concurrency controls. A customer submits one form; the backend validates it, rejects duplicates at the database level, locks the candidate provider rows in sorted order, rotates fairly through persistent cursors, inserts all three assignments in a single transaction, and emails the providers afterwards. The system also models subscription payments with **HMAC-SHA256-signed webhooks** (idempotent, tamper-evident) and pushes live dashboard updates over **Server-Sent Events** — no page refresh required.

## Architecture

```
┌─────────────────────────────────┐
│  Browser (customer / reviewer)  │
└───────────────┬─────────────────┘
                │  http://localhost:3000
                ▼
┌──────────────────────────────────────────────────────────────┐
│  frontend/  —  Next.js 16 (App Router, TypeScript, TW 4)     │
│  /  ·  /request-service  ·  /dashboard  ·  /test-tools       │
└───────────────┬──────────────────────────────▲───────────────┘
                │ REST over NEXT_PUBLIC_API_URL│ SSE feed
                │ (default :4000)              │ /api/events/leads (2.5 s)
                ▼                              │
┌──────────────────────────────────────────────┴───────────────┐
│  backend/  —  Express 5 + TypeScript + Prisma 7              │
│  /api/enquiries  /api/providers  /api/events  /api/subscribe │
│  /api/webhook (HMAC-SHA256)  /api/test (x-test-token)        │
│  src/lib: allocation · enquiries · webhook · notifications   │
└───────────────┬──────────────────────────────────────────────┘
                │  Prisma 7 (@prisma/adapter-pg, DATABASE_URL)
                ▼
┌──────────────────────────────────────────────────────────────┐
│  PostgreSQL                                                  │
│  services · providers · provider_services · enquiries ·      │
│  lead_assignments · rotation_cursors · payments ·            │
│  webhook_events · app_settings                               │
└──────────────────────────────────────────────────────────────┘
```

**Business rules implemented:** 3 services, 8 providers, quota 10 leads/provider/month. Providers 1–4 offer Services 1+3; Providers 5–8 offer Services 2+3. Service 1 → Provider 1 mandatory + 2 rotating from {2,3,4}; Service 2 → Provider 5 mandatory + 2 rotating from {6,7,8}; Service 3 → Providers 1,4 mandatory + 1 rotating from {2,3,5,6,7,8}. One enquiry per (mobile number, service); the same mobile may submit other services.

**How it works (one lead):**

1. Customer submits the form at `/request-service` → `POST /api/enquiries`.
2. Zod validates and normalises the input (10-digit mobile); a DB unique constraint rejects duplicates.
3. Inside a single transaction the engine locks the candidate providers in sorted order, checks the monthly quota, applies the mandatory + rotating rules, advances the persistent rotation cursor and inserts three `lead_assignments`.
4. After commit, provider e-mails are sent (Resend or simulated); failures are recorded on the assignment and retryable.
5. `/dashboard` receives the new state over SSE within ~2.5 s — counts, quota bars and lead lists update with no refresh.

**Features**

- Customer enquiry form with validation, duplicate protection (DB-level unique constraint) and instant 3-provider distribution.
- All-or-nothing allocation: mandatory + rotating rules, monthly quota, pending-allocation queue with human-readable reasons and safe retry.
- Persistent fair rotation (`rotation_cursors`) that survives restarts and multi-instance deployments.
- Deadlock-free concurrency: `SELECT … FOR UPDATE` in sorted order, one transaction per enquiry.
- Signed payment webhooks: HMAC-SHA256 with timing-safe compare, `eventId` idempotency, already-settled guards, full event audit trail.
- Live dashboards over Server-Sent Events — counts, quotas and lead lists update without refresh.
- Token-protected testing panel for concurrent leads, payment simulations, retries and provider toggles.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Backend | Express 5, Node.js 22+, TypeScript (tsx watch) |
| ORM / migrations | Prisma 7 with `@prisma/adapter-pg` driver adapter |
| Database | PostgreSQL |
| Real-time | Server-Sent Events (`GET /api/events/leads`, 2.5 s poll, emits on change) |
| Validation | Zod 4 (shared request schemas) |
| Webhook security | `node:crypto` HMAC-SHA256 + `timingSafeEqual` |
| E-mail | Resend HTTP API (optional — simulated delivery when unset) |

## Live demo

- **Deployment URL:** _pending_
- **API URL:** _pending_

_(Placeholders — real URLs will be filled in after deployment.)_

## Local setup

**Prerequisites:** Node.js 22+, PostgreSQL running locally (or a reachable instance), npm.

```bash
# 1. Backend — API on http://localhost:4000
cd backend
npm install
cp .env.example .env            # then edit DATABASE_URL (and secrets)
npx prisma migrate deploy       # apply the committed migrations
npx prisma db seed              # seeds 3 services, 8 providers, rotation cursors
npm run dev                     # tsx watch src/server.ts

# 2. Frontend — on http://localhost:3000 (new terminal)
cd frontend
npm install
npm run dev
```

If `frontend/.env.local` does not exist, create it with:

```
NEXT_PUBLIC_API_URL=http://localhost:4000
```

> **Note:** `npx prisma migrate deploy` applies existing migrations as-is. When developing the schema locally, run `npx prisma migrate dev` (or `npm run db:migrate:dev`) instead — it creates/updates migrations and regenerates the client. `npx prisma db seed` is also available as `npm run db:seed`.

## Environment variables

| Variable | Where | Required | Description |
|---|---|---|---|
| `DATABASE_URL` | `backend/.env` | **Yes** | PostgreSQL connection string used by the Prisma client, migrations and seed. |
| `PORT` | `backend/.env` | No (default `4000`) | Port the Express API listens on. |
| `CORS_ORIGIN` | `backend/.env` | No (default `http://localhost:3000`) | Comma-separated list of allowed browser origins (e.g. your Vercel frontend URL in production). |
| `WEBHOOK_SECRET` | `backend/.env` | **Yes** (for webhooks) | Shared secret for HMAC-SHA256 webhook signatures; webhook endpoints return 503 if unset. |
| `TEST_TOOLS_TOKEN` | `backend/.env` | **Yes** (for test panel) | Token sent as `x-test-token` on every `/api/test/*` route; returns 503 if unset. |
| `RESEND_API_KEY` | `backend/.env` | No | Enables real notification e-mails. Unset → simulated successful delivery. |
| `EMAIL_FROM` | `backend/.env` | No | From header for notifications (default `Prowider <onboarding@resend.dev>`). |
| `NEXT_PUBLIC_API_URL` | `frontend/.env.local` (local) / Vercel dashboard (deploy) | No (default `http://localhost:4000`) | Base URL of the backend used by the browser. `NEXT_PUBLIC_*` values are inlined at build time, so set them in the Vercel project **before** deploying. |

Real secrets never enter the repo — `.gitignore` excludes `backend/.env` and `frontend/.env.local`; only `.env.example` is committed.

## Testing walkthrough

Open **http://localhost:3000/test-tools** and unlock it with the token from `backend/.env`.

- **Local default token:** `dev_test_tools_token_change_me` (change it in production; the UI shows this hint on the lock screen).

What each panel demonstrates:

1. **Generate test leads** — fires 1 / 10 / 20 submissions **concurrently** through the real API. The last quarter of each batch repeats an earlier mobile+service pair, so you should see `duplicates rejected` proving DB-level duplicate prevention under load. The **Force notification failure** checkbox simulates SMTP failures — the assignments are still created, but `notificationStatus` becomes `FAILED` with the error recorded (visible in panel 4).
2. **Payment & webhook simulation** — creates a real PENDING payment, then delivers a signed gateway callback:
   - *Simulate successful payment* → subscription `ACTIVE`, quota boundary reset (`quotaReset: true`).
   - *Simulate failed payment* → payment `FAILED`, quota untouched.
   - *Trigger duplicate webhook* → same `eventId` delivered twice; second delivery must return `duplicate: true` and change nothing.
   - *Test invalid signature* → correctly shaped event signed with the wrong secret; must return **401** and be recorded with `signatureValid: false`.
3. **Provider quotas** — live used/remaining/subscription per provider, with **Deactivate/Activate** toggles. Deactivate a *mandatory* provider (e.g. Provider 1) and submit a Service 1 enquiry → it is parked as `PENDING_ALLOCATION` with a reason, never partially allocated.
4. **Pending allocations & failed notifications** — inspect parked enquiries and failed e-mails, then **Retry allocations / Retry notifications / Retry all** (retries update rows only; they never duplicate assignments).
5. **Payment & webhook event history** — every payment and every webhook delivery attempt, including rejected signatures.

**Two-tab live-update test:** open `/dashboard` in one tab and `/request-service` in another. Submit an enquiry in the second tab — within ~2.5 s the first tab's provider cards update (counts, quota bar, lead list) via the SSE stream, with no refresh. The dashboard shows a `Live` indicator while connected and falls back to 10 s polling if the stream drops.

## Project structure

```
LeadFlow/
├── README.md
├── docs/
│   ├── API.md                  # Full REST/SSE reference + signed-webhook curl
│   ├── DATABASE-DESIGN.md      # Tables, constraints, indexes, ER diagram
│   ├── LEAD-DISTRIBUTION.md    # Allocation engine, locking, rotation, retry
│   └── WEBHOOK-SECURITY.md     # HMAC scheme, idempotency, event history
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma       # Data model (Prisma 7)
│   │   ├── seed.ts             # 3 services, 8 providers, rotation cursors
│   │   └── migrations/         # Committed PostgreSQL migrations
│   ├── src/
│   │   ├── app.ts              # Express app: CORS, raw-body JSON, routes
│   │   ├── server.ts           # Listener (PORT, default 4000)
│   │   ├── routes/             # enquiries · providers · events · subscribe · webhooks · test
│   │   └── lib/
│   │       ├── allocation.ts   # Distribution engine (row locks, rotation)
│   │       ├── enquiries.ts    # Transactional enquiry creation
│   │       ├── webhook.ts      # HMAC verification + idempotent processing
│   │       ├── notifications.ts # E-mail delivery + failure recording
│   │       ├── queries.ts      # Dashboard / SSE read layer
│   │       └── constants.ts    # Services, providers, allocation rules
│   └── .env.example
└── frontend/
    ├── src/app/
    │   ├── page.tsx            # Landing
    │   ├── request-service/    # Customer enquiry form
    │   ├── dashboard/          # 8 provider dashboards, live SSE
    │   └── test-tools/         # Token-gated testing panel
    ├── src/lib/api.ts          # Typed API client (NEXT_PUBLIC_API_URL)
    └── .env.local              # NEXT_PUBLIC_API_URL (not committed)
```

## Smoke test (60 seconds)

With backend and frontend running:

```bash
# 1. Health
curl -s http://localhost:4000/api/health

# 2. Submit an enquiry → 201 with 3 assignedProviders
curl -s -X POST http://localhost:4000/api/enquiries -H 'Content-Type: application/json' \
  -d '{"customerName":"Smoke Test","mobileNumber":"9876543210","city":"Mumbai",
       "serviceCode":"SERVICE_3","description":"Smoke test submission for the reviewer."}'

# 3. Submit it again → 409 duplicate_enquiry (DB-level rule)

# 4. Watch quotas move: open /dashboard in a browser and watch the live indicator
```

Then open `http://localhost:3000/test-tools` and run *Generate 20 simultaneously* — expect `errors: 0`, `duplicates rejected: 5`, and a fair `byProvider` spread.

## Deployment notes

- Set `NEXT_PUBLIC_API_URL` in the Vercel project environment to the deployed API URL — it is inlined into the bundle at build time, so change it **before** deploying.
- Set `CORS_ORIGIN` to the deployed frontend origin(s), comma-separated.
- Generate strong `WEBHOOK_SECRET` and `TEST_TOOLS_TOKEN` values — the local dev defaults (`dev_…_change_me`) are for local use only.
- Against the production database run `npx prisma migrate deploy` once, then `npx prisma db seed` (idempotent).
- Point the payment gateway's callback at `POST <api-base>/api/webhook/payment-success` with the shared secret configured as `WEBHOOK_SECRET`.

## Documentation

- [docs/API.md](docs/API.md) — complete API reference (request/response examples, status codes, signed-webhook curl).
- [docs/DATABASE-DESIGN.md](docs/DATABASE-DESIGN.md) — schema, constraints, indexes and why each one exists.
- [docs/LEAD-DISTRIBUTION.md](docs/LEAD-DISTRIBUTION.md) — allocation algorithm, locking, rotation, concurrency and retries.
- [docs/WEBHOOK-SECURITY.md](docs/WEBHOOK-SECURITY.md) — HMAC signatures, idempotency, quota-reset guards and event history.
