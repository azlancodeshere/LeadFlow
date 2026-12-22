// Vercel Node function entry. The build step bundles the whole Express app
// (src/serverless.ts → dist/serverless.js) with esbuild; packages stay
// external so Vercel's file tracer includes node_modules normally.
// Replacing api/index.ts: the platform's per-file TS transpile cannot resolve
// extension-less imports of our TypeScript sources at runtime.
import app from "../dist/serverless.js";

// Keep the SSE live feed open as long as the platform allows; the browser
// reconnects automatically when the stream ends.
export const maxDuration = 300;

export default app;
