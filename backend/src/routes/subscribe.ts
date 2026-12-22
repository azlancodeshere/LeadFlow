import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";

const router = Router();

const subscribeSchema = z.object({
  providerCode: z.string().trim().min(1).optional(),
  providerId: z.string().trim().min(1).optional(),
  amountCents: z.number().int().positive().max(1_000_000).optional(),
});

/**
 * POST /api/subscribe
 * Creates a PENDING payment record for a provider. This endpoint deliberately
 * does NOT activate anything — activation happens only inside the signed
 * webhook handler after the payment gateway confirms the payment.
 */
router.post("/", async (req, res, next) => {
  try {
    const input = subscribeSchema.parse(req.body);
    if (!input.providerCode && !input.providerId) {
      res.status(400).json({ error: "providerCode or providerId is required" });
      return;
    }

    const provider = input.providerId
      ? await prisma.provider.findUnique({ where: { id: input.providerId } })
      : await prisma.provider.findUnique({ where: { code: input.providerCode } });

    if (!provider) {
      res.status(404).json({ error: "Provider not found" });
      return;
    }

    const payment = await prisma.payment.create({
      data: {
        providerId: provider.id,
        amountCents: input.amountCents ?? 4900,
        status: "PENDING",
      },
    });

    res.status(201).json({
      payment: {
        id: payment.id,
        providerCode: provider.code,
        providerName: provider.name,
        amountCents: payment.amountCents,
        currency: payment.currency,
        status: payment.status,
        createdAt: payment.createdAt,
      },
      message: "Payment created. It activates only after a signed payment-success webhook is received.",
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "validation_error", issues: err.issues });
      return;
    }
    next(err);
  }
});

/** GET /api/subscribe — payment history (most recent first). */
router.get("/", async (req, res, next) => {
  try {
    const providerCode = typeof req.query.providerCode === "string" ? req.query.providerCode : undefined;
    const payments = await prisma.payment.findMany({
      where: providerCode ? { provider: { code: providerCode } } : undefined,
      include: { provider: { select: { code: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json({
      payments: payments.map((p) => ({
        id: p.id,
        providerCode: p.provider.code,
        providerName: p.provider.name,
        amountCents: p.amountCents,
        currency: p.currency,
        status: p.status,
        failureReason: p.failureReason,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
