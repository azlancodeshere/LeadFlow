// Serverless entry — bundled to dist/serverless.js by esbuild at build time.
// Kept separate from server.ts (which calls app.listen) so the Vercel function
// gets the Express app as a plain request handler with no side effects.
import app from "./app";

export default app;
