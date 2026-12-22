// Guards every /api/test/* endpoint (and therefore the /test-tools page's
// power): a caller must present the shared TEST_TOOLS_TOKEN. Timing-safe
// comparison; fails closed when the token is not configured.

import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function requireTestToken(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.TEST_TOOLS_TOKEN;
  if (!expected) {
    res.status(503).json({ error: "TEST_TOOLS_TOKEN is not configured on the server." });
    return;
  }
  const provided = req.header("x-test-token") ?? "";
  if (!provided || !safeEqual(provided, expected)) {
    res.status(401).json({ error: "Invalid or missing test tools token." });
    return;
  }
  next();
}
