import { Router } from "express";
import { ZodError } from "zod";
import { createEnquiry } from "../lib/enquiries";

const router = Router();

/**
 * POST /api/enquiries
 * Public customer enquiry submission. Validates, saves and immediately runs
 * the lead-distribution process.
 *
 * 201 → allocated (or saved as pending allocation with a reason)
 * 400 → validation error
 * 409 → duplicate (same mobile number + same service already exists)
 */
router.post("/", async (req, res, next) => {
  try {
    const result = await createEnquiry(req.body);

    if (result.kind === "DUPLICATE") {
      res.status(409).json({
        error: "duplicate_enquiry",
        message:
          "This mobile number has already submitted an enquiry for this service. " +
          "The same number can still submit enquiries for other services.",
      });
      return;
    }

    const enquiry = {
      id: result.enquiry.id,
      customerName: result.enquiry.customerName,
      mobileNumber: result.enquiry.mobileNumber,
      city: result.enquiry.city,
      description: result.enquiry.description,
      status: result.enquiry.status,
      pendingReason: result.enquiry.pendingReason,
      createdAt: result.enquiry.createdAt,
      service: { code: result.enquiry.service.code, name: result.enquiry.service.name },
    };

    if (result.kind === "PENDING") {
      res.status(201).json({
        status: "PENDING_ALLOCATION",
        enquiry,
        message: "Your enquiry was saved, but no providers are currently eligible. It is queued for allocation.",
      });
      return;
    }

    res.status(201).json({
      status: "ALLOCATED",
      enquiry,
      assignedProviders: result.assigned,
      notifications: result.notifications,
    });
  } catch (err) {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: "validation_error",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
      return;
    }
    next(err);
  }
});

export default router;
