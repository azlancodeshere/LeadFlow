// Testing panel API — every endpoint behind requireTestToken so ordinary
// visitors cannot generate leads, move money or reset quotas.

import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireTestToken } from "../lib/test-auth";
import { createEnquiry } from "../lib/enquiries";
import { getProviderSummaries } from "../lib/queries";
import { allocateEnquiry } from "../lib/allocation";
import { recordNotificationOutcome, sendProviderNotification } from "../lib/notifications";
import { processPaymentWebhook, signPayload } from "../lib/webhook";
import { SERVICES } from "../lib/constants";

const router = Router();
router.use(requireTestToken);

// ---------------------------------------------------------------------------
// POST /api/test/generate-leads  { count, serviceCode?, forceNotificationFailure? }
// Fires `count` submissions concurrently (Promise.allSettled) against the real
// allocation pipeline. The last quarter of the batch intentionally repeats an
// earlier mobile+service pair so duplicate prevention is exercised under load.
// ---------------------------------------------------------------------------
const generateSchema = z.object({
  count: z.number().int().min(1).max(50).default(1),
  serviceCode: z.enum(["SERVICE_1", "SERVICE_2", "SERVICE_3"]).optional(),
  forceNotificationFailure: z.boolean().optional(),
});

router.post("/generate-leads", async (req, res, next) => {
  try {
    const input = generateSchema.parse(req.body ?? {});
    const serviceCodes = SERVICES.map((s) => s.code);
    const duplicateCount = Math.floor(input.count / 4);

    const inputs: unknown[] = [];
    for (let i = 0; i < input.count; i++) {
      if (i >= input.count - duplicateCount && inputs.length > 0) {
        // Exact copy of an earlier submission → must be rejected with 409.
        inputs.push({ ...(inputs[i - duplicateCount] as object) });
      } else {
        inputs.push({
          customerName: `Test Customer ${i + 1}`,
          mobileNumber: `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`,
          city: ["Mumbai", "Delhi", "Bengaluru", "Pune", "Chennai"][i % 5],
          serviceCode: input.serviceCode ?? serviceCodes[Math.floor(Math.random() * serviceCodes.length)],
          description: `Automated test lead #${i + 1} generated from the testing panel.`,
        });
      }
    }

    const startedAt = Date.now();
    const settled = await Promise.allSettled(
      inputs.map((i) => createEnquiry(i, { forceNotificationFailure: input.forceNotificationFailure })),
    );
    const durationMs = Date.now() - startedAt;

    let created = 0;
    let duplicates = 0;
    let pendingAllocation = 0;
    let errors = 0;
    let notificationsFailed = 0;
    const byProvider: Record<string, number> = {};
    const pendingReasons: string[] = [];
    const failures: { index: number; error: string }[] = [];

    settled.forEach((r, index) => {
      if (r.status === "rejected") {
        errors += 1;
        failures.push({ index, error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
        return;
      }
      const value = r.value;
      if (value.kind === "DUPLICATE") {
        duplicates += 1;
        return;
      }
      if (value.kind === "PENDING") {
        pendingAllocation += 1;
        pendingReasons.push(value.reason);
        return;
      }
      created += 1;
      for (const p of value.assigned) byProvider[p.code] = (byProvider[p.code] ?? 0) + 1;
      notificationsFailed += value.notifications.filter((n) => !n.ok).length;
    });

    res.json({
      requested: input.count,
      created,
      duplicates,
      pendingAllocation,
      errors,
      notificationsFailed,
      durationMs,
      byProvider,
      pendingReasons,
      failures,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "validation_error", issues: err.issues });
      return;
    }
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/test/payments  { mode, providerCode? }
//   success          → signed payment-success webhook (activates + resets quota)
//   failed           → signed payment-failed webhook (no quota change)
//   duplicate        → same signed event delivered twice (2nd must be a no-op)
//   invalid-signature → correctly-shaped event signed with the wrong secret
// ---------------------------------------------------------------------------
const paymentsSchema = z.object({
  mode: z.enum(["success", "failed", "duplicate", "invalid-signature"]),
  providerCode: z.string().trim().min(1).default("PROVIDER_1"),
  amountCents: z.number().int().positive().max(1_000_000).optional(),
});

router.post("/payments", async (req, res, next) => {
  try {
    const input = paymentsSchema.parse(req.body ?? {});
    const provider = await prisma.provider.findUnique({ where: { code: input.providerCode } });
    if (!provider) {
      res.status(404).json({ error: `Unknown provider "${input.providerCode}"` });
      return;
    }
    const secret = process.env.WEBHOOK_SECRET;
    if (!secret) {
      res.status(503).json({ error: "WEBHOOK_SECRET is not configured on the server." });
      return;
    }

    // Fresh pending payment so every simulation exercises the full lifecycle.
    const payment = await prisma.payment.create({
      data: { providerId: provider.id, amountCents: input.amountCents ?? 4900 },
    });

    const buildEvent = (type: string, reason?: string): string =>
      JSON.stringify({
        eventId: `evt_${randomUUID()}`,
        type,
        data: {
          paymentId: payment.id,
          providerId: provider.id,
          amountCents: payment.amountCents,
          ...(reason ? { reason } : {}),
        },
      });

    if (input.mode === "invalid-signature") {
      const raw = buildEvent("payment.succeeded");
      const badSignature = signPayload(raw, "definitely-the-wrong-secret");
      const result = await processPaymentWebhook({
        kind: "success",
        rawBody: Buffer.from(raw),
        signatureHeader: badSignature,
      });
      res.json({
        mode: input.mode,
        paymentId: payment.id,
        providerCode: provider.code,
        result,
        passed: result.status === 401,
        note: "Expected 401 — invalid signatures must be rejected and recorded.",
      });
      return;
    }

    if (input.mode === "failed") {
      const raw = buildEvent("payment.failed", "Card declined (simulated by test tools)");
      const result = await processPaymentWebhook({
        kind: "failed",
        rawBody: Buffer.from(raw),
        signatureHeader: signPayload(raw, secret),
      });
      res.json({ mode: input.mode, paymentId: payment.id, providerCode: provider.code, result });
      return;
    }

    const raw = buildEvent("payment.succeeded");
    const signature = signPayload(raw, secret);
    const firstDelivery = await processPaymentWebhook({
      kind: "success",
      rawBody: Buffer.from(raw),
      signatureHeader: signature,
    });

    if (input.mode === "duplicate") {
      const secondDelivery = await processPaymentWebhook({
        kind: "success",
        rawBody: Buffer.from(raw),
        signatureHeader: signature,
      });
      res.json({
        mode: input.mode,
        paymentId: payment.id,
        providerCode: provider.code,
        firstDelivery,
        secondDelivery,
        passed: firstDelivery.status === 200 && secondDelivery.status === 200 && secondDelivery.body.duplicate === true,
        note: "Same eventId delivered twice — the second delivery must be acknowledged but not processed again.",
      });
      return;
    }

    res.json({ mode: input.mode, paymentId: payment.id, providerCode: provider.code, result: firstDelivery });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "validation_error", issues: err.issues });
      return;
    }
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/test/status — quotas, pending allocations, failed notifications,
// payment history and webhook event history.
// ---------------------------------------------------------------------------
router.get("/status", async (_req, res, next) => {
  try {
    const [
      providers,
      pendingAllocations,
      failedNotifications,
      payments,
      webhookEvents,
      rotationCursors,
      enquiryCount,
      assignmentCount,
    ] = await Promise.all([
      getProviderSummaries(),
      prisma.enquiry.findMany({
        where: { status: "PENDING_ALLOCATION" },
        include: { service: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.leadAssignment.findMany({
        where: { notificationStatus: "FAILED" },
        include: { provider: true, enquiry: { include: { service: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.payment.findMany({
        include: { provider: { select: { code: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      prisma.webhookEvent.findMany({ orderBy: { receivedAt: "desc" }, take: 30 }),
      prisma.rotationCursor.findMany({ orderBy: { poolKey: "asc" } }),
      prisma.enquiry.count(),
      prisma.leadAssignment.count(),
    ]);

    res.json({
      providers,
      pendingAllocations: pendingAllocations.map((e) => ({
        id: e.id,
        customerName: e.customerName,
        mobileNumber: e.mobileNumber,
        city: e.city,
        serviceCode: e.service.code,
        reason: e.pendingReason,
        createdAt: e.createdAt,
      })),
      failedNotifications: failedNotifications.map((a) => ({
        id: a.id,
        providerCode: a.provider.code,
        providerName: a.provider.name,
        customerName: a.enquiry.customerName,
        mobileNumber: a.enquiry.mobileNumber,
        serviceCode: a.enquiry.service.code,
        error: a.notificationError,
        attempts: a.notificationAttempts,
        createdAt: a.createdAt,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        providerCode: p.provider.code,
        amountCents: p.amountCents,
        status: p.status,
        failureReason: p.failureReason,
        createdAt: p.createdAt,
      })),
      webhookEvents: webhookEvents.map((e) => ({
        id: e.id,
        eventId: e.eventId,
        claimedEventId: e.claimedEventId,
        type: e.type,
        signatureValid: e.signatureValid,
        outcome: e.outcome,
        receivedAt: e.receivedAt,
      })),
      rotationCursors: rotationCursors.map((c) => ({
        poolKey: c.poolKey,
        cursor: c.cursor,
        updatedAt: c.updatedAt,
      })),
      counts: { enquiries: enquiryCount, assignments: assignmentCount },
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/test/retry  { type: "notifications" | "allocations" | "all", id? }
// Re-sends failed/stuck notifications and re-runs allocation for enquiries
// that are pending. Optional `id` retries a single notification assignment or
// pending enquiry. Never creates duplicate assignments (updates only).
// ---------------------------------------------------------------------------
const retrySchema = z.object({
  type: z.enum(["notifications", "allocations", "all"]).default("all"),
  id: z.string().trim().min(1).optional(),
});

router.post("/retry", async (req, res, next) => {
  try {
    const input = retrySchema.parse(req.body ?? {});
    const out: Record<string, unknown> = {};

    if (input.type === "notifications" || input.type === "all") {
      out.notifications = await retryNotifications(input.type === "notifications" ? input.id : undefined);
    }
    if (input.type === "allocations" || input.type === "all") {
      out.allocations = await retryAllocations(input.type === "allocations" ? input.id : undefined);
    }

    res.json(out);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "validation_error", issues: err.issues });
      return;
    }
    next(err);
  }
});

async function retryNotifications(onlyId?: string) {
  const staleCutoff = new Date(Date.now() - 30_000);
  const stuck = await prisma.leadAssignment.findMany({
    where: onlyId
      ? { id: onlyId }
      : {
          OR: [
            { notificationStatus: "FAILED" },
            { notificationStatus: "PENDING", createdAt: { lt: staleCutoff } },
          ],
        },
    include: { provider: true, enquiry: { include: { service: true } } },
    take: 100,
  });

  let recovered = 0;
  let stillFailing = 0;
  const details: { assignmentId: string; providerCode: string; ok: boolean; error: string | null }[] = [];

  for (const a of stuck) {
    // Retries never carry the force-failure flag — they attempt real delivery.
    const result = await sendProviderNotification({ enquiry: a.enquiry, provider: a.provider });
    await recordNotificationOutcome(a.id, result);
    if (result.ok) recovered += 1;
    else stillFailing += 1;
    details.push({ assignmentId: a.id, providerCode: a.provider.code, ok: result.ok, error: result.error ?? null });
  }

  return { attempted: stuck.length, recovered, stillFailing, details };
}

async function retryAllocations(onlyId?: string) {
  const pending = await prisma.enquiry.findMany({
    where: onlyId ? { id: onlyId, status: "PENDING_ALLOCATION" } : { status: "PENDING_ALLOCATION" },
    include: { service: true },
    take: 100,
  });

  let allocated = 0;
  let stillPending = 0;
  const details: { enquiryId: string; status: string; reason?: string; error?: string }[] = [];

  for (const e of pending) {
    try {
      const outcome = await prisma.$transaction(
        (tx) => allocateEnquiry(tx, e.id, e.service.code),
        { timeout: 20_000, maxWait: 10_000 },
      );

      if (outcome.status === "ALLOCATED") {
        allocated += 1;
        // Notify only assignments that are still PENDING — never re-creates rows.
        const withService = await prisma.enquiry.findUniqueOrThrow({
          where: { id: e.id },
          include: { service: true },
        });
        const fresh = await prisma.leadAssignment.findMany({
          where: { enquiryId: e.id, notificationStatus: "PENDING" },
          include: { provider: true },
        });
        await Promise.all(
          fresh.map(async (a) => {
            const r = await sendProviderNotification({ enquiry: withService, provider: a.provider });
            await recordNotificationOutcome(a.id, r);
          }),
        );
        details.push({ enquiryId: e.id, status: "ALLOCATED" });
      } else {
        stillPending += 1;
        await prisma.enquiry.update({
          where: { id: e.id },
          data: { pendingReason: outcome.reason },
        });
        details.push({ enquiryId: e.id, status: "PENDING_ALLOCATION", reason: outcome.reason });
      }
    } catch (err) {
      stillPending += 1;
      details.push({
        enquiryId: e.id,
        status: "ERROR",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { attempted: pending.length, allocated, stillPending, details };
}

// ---------------------------------------------------------------------------
// POST /api/test/toggle  { providerCode, isActive }
// Flip a provider active/inactive to demonstrate that inactive providers stop
// receiving leads (and that a mandatory provider going inactive parks leads in
// pending allocation instead of silently breaking the rules).
// ---------------------------------------------------------------------------
const toggleSchema = z.object({
  providerCode: z.string().trim().min(1),
  isActive: z.boolean(),
});

router.post("/toggle", async (req, res, next) => {
  try {
    const input = toggleSchema.parse(req.body);
    const provider = await prisma.provider.findUnique({ where: { code: input.providerCode } });
    if (!provider) {
      res.status(404).json({ error: `Unknown provider "${input.providerCode}"` });
      return;
    }
    const updated = await prisma.provider.update({
      where: { id: provider.id },
      data: { isActive: input.isActive },
    });
    res.json({
      providerCode: updated.code,
      isActive: updated.isActive,
      message: `${updated.name} is now ${updated.isActive ? "ACTIVE" : "INACTIVE"}.`,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "validation_error", issues: err.issues });
      return;
    }
    next(err);
  }
});

export default router;
