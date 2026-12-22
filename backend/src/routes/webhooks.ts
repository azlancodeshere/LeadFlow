import { Router } from "express";
import type { Request } from "express";
import { processPaymentWebhook } from "../lib/webhook";

const router = Router();

function rawBodyOf(req: Request): Buffer {
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  if (raw) return raw;
  // Fallback: re-serialise (express.json always stores rawBody via verify()).
  return Buffer.from(JSON.stringify(req.body ?? {}), "utf8");
}

/**
 * POST /api/webhook/payment-success
 * Simulated payment-gateway callback. Requires a valid HMAC-SHA256 signature
 * over the raw body (`x-prowider-signature: sha256=<hex>`). Idempotent on
 * eventId — duplicate deliveries are acknowledged but never processed twice.
 */
router.post("/payment-success", async (req, res, next) => {
  try {
    const result = await processPaymentWebhook({
      kind: "success",
      rawBody: rawBodyOf(req),
      signatureHeader: req.header("x-prowider-signature") ?? undefined,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

/** POST /api/webhook/payment-failed — same signature rules, marks the
 *  payment failed and never touches the quota. */
router.post("/payment-failed", async (req, res, next) => {
  try {
    const result = await processPaymentWebhook({
      kind: "failed",
      rawBody: rawBodyOf(req),
      signatureHeader: req.header("x-prowider-signature") ?? undefined,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

export default router;
