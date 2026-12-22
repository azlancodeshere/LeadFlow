import { Router } from "express";
import { getLiveSnapshot } from "../lib/queries";

const router = Router();

/**
 * GET /api/events/leads — Server-Sent Events live feed.
 *
 * The stream polls the database every 2.5s and only emits a payload when the
 * state actually changed (lead counts, quota, latest assignment time). The
 * dashboard listens here so provider cards update without a page refresh.
 *
 * Works across serverless instances because all state comes from the DB —
 * nothing is held in process memory.
 */
router.get("/leads", (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();

  let closed = false;
  let lastPayload = "";
  let ticking = false;

  const tick = async () => {
    if (closed || ticking) return;
    ticking = true;
    try {
      const snapshot = await getLiveSnapshot();
      const json = JSON.stringify(snapshot);
      if (json !== lastPayload) {
        lastPayload = json;
        res.write(`data: ${json}\n\n`);
      } else {
        res.write(`: keep-alive\n\n`);
      }
    } catch (err) {
      console.error("[sse] snapshot failed:", err);
      if (!closed) res.write(`: snapshot-error\n\n`);
    } finally {
      ticking = false;
    }
  };

  void tick();
  const interval = setInterval(() => void tick(), 2500);
  const heartbeat = setInterval(() => {
    if (!closed) res.write(`: ping ${Date.now()}\n\n`);
  }, 15_000);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(interval);
    clearInterval(heartbeat);
    res.end();
  };
  req.on("close", cleanup);
  res.on("close", cleanup);
});

export default router;
