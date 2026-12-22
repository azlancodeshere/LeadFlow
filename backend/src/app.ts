import express from "express";
import cors from "cors";
import enquiriesRouter from "./routes/enquiries";
import providersRouter from "./routes/providers";
import eventsRouter from "./routes/events";
import subscribeRouter from "./routes/subscribe";
import webhooksRouter from "./routes/webhooks";
import testRouter from "./routes/test";

const app = express();
app.disable("x-powered-by");

// --- CORS ------------------------------------------------------------------
const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser callers (curl, server-to-server) and configured origins.
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes("*")) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "x-test-token", "x-prowider-signature"],
  }),
);

// --- JSON body parsing, keeping raw bytes for HMAC verification -------------
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

// --- Routes ----------------------------------------------------------------
app.get("/", (_req, res) => {
  res.type("html").send(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Prowider API</title></head>` +
      `<body style="font-family:system-ui,-apple-system,sans-serif;background:#f2f5f9;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0">` +
      `<main style="max-width:36rem;padding:2rem;border:1px solid #dde3ec;border-left:4px solid #1d4ed8;border-radius:8px;background:#ffffff">` +
      `<h1 style="font-size:1.2rem;margin:0 0 0.5rem">Prowider API</h1>` +
      `<p style="color:#475569;font-size:0.9rem;line-height:1.6">Express 5 + Prisma 7 + PostgreSQL backend.</p>` +
      `<p style="font-size:0.9rem">Health check: <a style="color:#1d4ed8;font-weight:600" href="/api/health">GET /api/health</a></p>` +
      `<p style="color:#64748b;font-size:0.78rem;margin-top:1.25rem">API reference: docs/API.md</p></main></body></html>`,
  );
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "prowider-api", time: new Date().toISOString() });
});

app.use("/api/enquiries", enquiriesRouter);
app.use("/api/providers", providersRouter);
app.use("/api/events", eventsRouter);
app.use("/api/subscribe", subscribeRouter);
app.use("/api/webhook", webhooksRouter);
app.use("/api/test", testRouter);

// --- 404 -------------------------------------------------------------------
app.use((req, res) => {
  res.status(404).json({ error: "Not found", path: req.originalUrl });
});

// --- Error handler ---------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[api] unhandled error:", err);
  if (res.headersSent) return;
  res.status(500).json({ error: "Internal server error" });
});

export default app;
