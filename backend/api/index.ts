// Vercel entry point: the whole Express app runs as a single Node function.
// vercel.json rewrites every path to this handler, so Express sees the
// original URL and its routers (/api/...) work unchanged — including SSE.
import type { IncomingMessage, ServerResponse } from "node:http";

// Keep the SSE live feed alive as long as the platform allows; the browser
// reconnects automatically when the stream ends.
export const maxDuration = 300;

import app from "../src/app";

const handler = app as unknown as (req: IncomingMessage, res: ServerResponse) => void;

export default handler;
