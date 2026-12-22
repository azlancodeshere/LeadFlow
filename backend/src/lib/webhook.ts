// Payment webhook handling with HMAC-SHA256 signature verification and
// idempotent event processing.
//
// Security model:
//   * Every request must carry `x-prowider-signature: sha256=<hex>` computed as
//     HMAC-SHA256(rawBody, WEBHOOK_SECRET). Verification uses timing-safe
//     comparison. Invalid signatures are rejected with 401 and recorded.
//   * Each valid event carries a unique gateway `eventId`. Processing happens
//     in a transaction that inserts the event row first-class: a second
//     delivery of the same eventId hits the unique constraint and is reported
//     as a duplicate with NO side effects (no quota reset, no status change).
//   * A payment that is already SUCCEEDED is never re-processed even if it
//     arrives under a different eventId — so quota can only reset once per
//     payment.

import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "./prisma";

export const SIGNATURE_HEADER = "x-prowider-signature";

export function signPayload(rawBody: string | Buffer, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

export function verifySignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
): boolean {
  if (!header) return false;
  const match = /^sha256=([a-fA-F0-9]{64})$/.exec(header.trim());
  if (!match) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"), "hex");
  const received = Buffer.from(match[1], "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

interface WebhookPayload {
  eventId: string;
  type: string;
  data: {
    paymentId: string;
    providerId?: string;
    amountCents?: number;
    reason?: string;
  };
}

export interface WebhookInput {
  kind: "success" | "failed";
  rawBody: Buffer;
  signatureHeader: string | undefined;
}

export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

function safeClaimedEventId(raw: Buffer): string | null {
  try {
    const parsed = JSON.parse(raw.toString("utf8")) as Partial<WebhookPayload>;
    return typeof parsed.eventId === "string" ? parsed.eventId.slice(0, 200) : null;
  } catch {
    return null;
  }
}

export async function processPaymentWebhook(input: WebhookInput): Promise<WebhookResult> {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) {
    return { status: 503, body: { error: "WEBHOOK_SECRET is not configured on the server." } };
  }

  const expectedType = input.kind === "success" ? "payment.succeeded" : "payment.failed";
  const raw = input.rawBody;

  // ---- 1. Signature -------------------------------------------------------
  if (!verifySignature(raw, input.signatureHeader, secret)) {
    await prisma.webhookEvent
      .create({
        data: {
          eventId: null,
          claimedEventId: safeClaimedEventId(raw),
          type: expectedType,
          signatureValid: false,
          outcome: "REJECTED_SIGNATURE",
          raw: raw.toString("utf8").slice(0, 2000),
        },
      })
      .catch(() => undefined); // history is best-effort for untrusted input
    return { status: 401, body: { error: "Invalid webhook signature" } };
  }

  // ---- 2. Payload validation ---------------------------------------------
  let payload: WebhookPayload;
  try {
    payload = JSON.parse(raw.toString("utf8")) as WebhookPayload;
  } catch {
    await recordEvent({ type: expectedType, signatureValid: true, outcome: "MALFORMED", raw });
    return { status: 400, body: { error: "Malformed JSON payload" } };
  }

  const validShape =
    typeof payload === "object" &&
    typeof payload.eventId === "string" &&
    payload.eventId.length > 0 &&
    payload.type === expectedType &&
    typeof payload.data?.paymentId === "string";

  if (!validShape) {
    await recordEvent({ type: expectedType, signatureValid: true, outcome: "MALFORMED", raw });
    return {
      status: 400,
      body: { error: `Invalid payload: expected { eventId, type: "${expectedType}", data: { paymentId } }` },
    };
  }

  // ---- 3. Idempotent processing ------------------------------------------
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const existing = await tx.webhookEvent.findUnique({ where: { eventId: payload.eventId } });
        if (existing) {
          return { outcome: "DUPLICATE" as const, storedOutcome: existing.outcome };
        }

        const lockedPayments = await tx.$queryRaw<
          { id: string; providerId: string; status: string; providerCode: string }[]
        >`
          SELECT pay.id, pay."providerId", pay.status, prov.code AS "providerCode"
          FROM "payments" pay
          JOIN "providers" prov ON prov.id = pay."providerId"
          WHERE pay.id = ${payload.data.paymentId}
          FOR UPDATE OF pay`;

        const payment = lockedPayments[0];

        if (!payment) {
          await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              type: payload.type,
              signatureValid: true,
              outcome: "UNKNOWN_PAYMENT",
              raw: raw.toString("utf8").slice(0, 2000),
            },
          });
          return { outcome: "NO_PAYMENT" as const };
        }

        if (payment.status === "SUCCEEDED" || (input.kind === "failed" && payment.status === "FAILED")) {
          // Already settled — record the delivery but do NOT touch quota again.
          await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              paymentId: payment.id,
              type: payload.type,
              signatureValid: true,
              outcome: "ALREADY_SETTLED",
              raw: raw.toString("utf8").slice(0, 2000),
            },
          });
          return { outcome: "ALREADY_SETTLED" as const, payment };
        }

        if (input.kind === "success") {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: "SUCCEEDED", failureReason: null },
          });
          // Activate subscription and reset the monthly quota to 10 using the
          // database clock (now()) so quota boundaries never suffer from clock
          // skew between Node.js and PostgreSQL.
          await tx.$executeRaw`
            UPDATE "providers"
            SET "subscriptionStatus" = 'ACTIVE'::"SubscriptionStatus",
                "quotaResetAt" = now()
            WHERE id = ${payment.providerId}`;
        } else {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "FAILED",
              failureReason:
                typeof payload.data.reason === "string" && payload.data.reason
                  ? payload.data.reason.slice(0, 500)
                  : "Payment declined by gateway",
            },
          });
        }

        await tx.webhookEvent.create({
          data: {
            eventId: payload.eventId,
            paymentId: payment.id,
            type: payload.type,
            signatureValid: true,
            outcome: "PROCESSED",
            raw: raw.toString("utf8").slice(0, 2000),
          },
        });

        return { outcome: "PROCESSED" as const, payment };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );

    switch (result.outcome) {
      case "DUPLICATE":
        return {
          status: 200,
          body: { received: true, processed: false, duplicate: true, message: "Event already processed" },
        };
      case "NO_PAYMENT":
        return { status: 404, body: { received: false, error: "Unknown payment id" } };
      case "ALREADY_SETTLED":
        return {
          status: 200,
          body: { received: true, processed: false, alreadySettled: true, message: "Payment already settled" },
        };
      case "PROCESSED": {
        const payment = result.payment!;
        if (input.kind === "success") {
          return {
            status: 200,
            body: {
              received: true,
              processed: true,
              paymentId: payment.id,
              providerCode: payment.providerCode,
              subscription: "ACTIVE",
              quotaReset: true,
            },
          };
        }
        return {
          status: 200,
          body: { received: true, processed: true, paymentId: payment.id, paymentStatus: "FAILED" },
        };
      }
    }
  } catch (err) {
    // Two concurrent deliveries of the same eventId: the loser hits the unique
    // constraint on webhook_events.event_id — report it as a duplicate.
    if (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002") {
      return {
        status: 200,
        body: { received: true, processed: false, duplicate: true, message: "Event already processed" },
      };
    }
    throw err;
  }
}

async function recordEvent(data: {
  type: string;
  signatureValid: boolean;
  outcome: string;
  raw: Buffer;
  eventId?: string;
  paymentId?: string;
  claimedEventId?: string;
}): Promise<void> {
  await prisma.webhookEvent
    .create({
      data: {
        eventId: data.eventId ?? null,
        claimedEventId: data.claimedEventId,
        paymentId: data.paymentId,
        type: data.type,
        signatureValid: data.signatureValid,
        outcome: data.outcome,
        raw: data.raw.toString("utf8").slice(0, 2000),
      },
    })
    .catch(() => undefined);
}
