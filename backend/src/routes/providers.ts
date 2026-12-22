import { Router } from "express";
import { getProviderLeads, getProviderSummaries } from "../lib/queries";

const router = Router();

/** GET /api/providers — all eight providers with quota usage (dashboard). */
router.get("/", async (_req, res, next) => {
  try {
    const providers = await getProviderSummaries();
    res.json({ providers });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/providers/:id/leads?search=&service=&page=&pageSize=
 * Paginated, searchable lead list for one provider.
 */
router.get("/:id/leads", async (req, res, next) => {
  try {
    const page = Number.parseInt(String(req.query.page ?? "1"), 10);
    const pageSize = Number.parseInt(String(req.query.pageSize ?? "5"), 10);
    const result = await getProviderLeads(req.params.id, {
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      serviceCode: typeof req.query.service === "string" ? req.query.service : undefined,
      page: Number.isNaN(page) ? 1 : page,
      pageSize: Number.isNaN(pageSize) ? 5 : pageSize,
    });
    if (!result) {
      res.status(404).json({ error: "Provider not found" });
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
