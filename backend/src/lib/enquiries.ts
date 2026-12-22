// Enquiry submission service: validate → insert → allocate → notify.
//
// The insert + allocation happen in ONE database transaction:
//   * duplicate (mobileNumber, serviceId) is rejected by a unique constraint,
//     so concurrent duplicate submissions cannot both succeed;
//   * allocation locks providers, checks quota and inserts all three
//     assignments atomically — no partially allocated leads are possible.
// Notification delivery happens after commit and can never lose the lead.

import { z } from "zod";
import { prisma } from "./prisma";
import { allocateEnquiry, type AllocationOutcome } from "./allocation";
import { recordNotificationOutcome, sendProviderNotification } from "./notifications";
import type { Enquiry, Service } from "../generated/prisma/client";

const SERVICE_CODES = ["SERVICE_1", "SERVICE_2", "SERVICE_3"] as const;

export const enquiryInputSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters")
    .max(120, "Customer name must be at most 120 characters"),
  mobileNumber: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    let s = value.replace(/[\s\-().]/g, "");
    if (s.startsWith("+91")) s = s.slice(3);
    else if (s.length === 12 && s.startsWith("91")) s = s.slice(2);
    return s;
  }, z.string().regex(/^\d{10}$/, "Mobile number must be exactly 10 digits")),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters")
    .max(80, "City must be at most 80 characters"),
  serviceCode: z.enum(SERVICE_CODES, { message: "Please choose Service 1, Service 2 or Service 3" }),
  description: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters")
    .max(2000, "Description must be at most 2000 characters"),
});

export type EnquiryInput = z.infer<typeof enquiryInputSchema>;

export interface NotificationAttempt {
  providerId: string;
  providerCode: string;
  providerName: string;
  ok: boolean;
  error: string | null;
  simulated: boolean;
}

export type CreateEnquiryResult =
  | {
      kind: "CREATED";
      enquiry: Enquiry & { service: Service };
      assigned: { id: string; code: string; name: string }[];
      notifications: NotificationAttempt[];
    }
  | { kind: "DUPLICATE" }
  | { kind: "PENDING"; enquiry: Enquiry & { service: Service }; reason: string };

// P2002 raised by tx.enquiry.create can only be the (mobileNumber, serviceId)
// unique constraint — that is the only unique constraint on the enquiry table
// besides the (impossible to collide) cuid primary key.
function isDuplicateMobileError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: string; meta?: { target?: unknown } };
  if (e.code !== "P2002") return false;
  const target = e.meta?.target;
  const parts = Array.isArray(target) ? target : target !== undefined ? [target] : [];
  if (parts.length === 0) return true;
  return parts.some((p) => String(p).toLowerCase().includes("mobilenumber"));
}

export async function createEnquiry(
  rawInput: unknown,
  opts: { forceNotificationFailure?: boolean } = {},
): Promise<CreateEnquiryResult> {
  const input = enquiryInputSchema.parse(rawInput);

  const service = await prisma.service.findUniqueOrThrow({ where: { code: input.serviceCode } });

  // ---- Phase 1: persist enquiry + allocation atomically --------------------
  // Let unique-constraint violations escape the transaction callback so
  // PostgreSQL rolls back cleanly instead of running commit on an aborted tx.
  let txResult:
    | { enquiry: Enquiry; alloc: AllocationOutcome };
  try {
    txResult = await prisma.$transaction(
      async (tx) => {
        const created = await tx.enquiry.create({
          data: {
            customerName: input.customerName,
            mobileNumber: input.mobileNumber,
            city: input.city,
            serviceId: service.id,
            description: input.description,
            status: "RECEIVED",
          },
        });
        const alloc = await allocateEnquiry(tx, created.id, input.serviceCode);
        if (alloc.status === "PENDING_ALLOCATION") {
          const updated = await tx.enquiry.update({
            where: { id: created.id },
            data: { status: "PENDING_ALLOCATION", pendingReason: alloc.reason },
          });
          return { enquiry: updated, alloc };
        }
        return { enquiry: created, alloc };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  } catch (err) {
    // Unique-constraint violation on (mobileNumber, serviceId):
    // another request already submitted this enquiry for this service.
    if (isDuplicateMobileError(err)) return { kind: "DUPLICATE" };
    throw err;
  }
  const enquiry = txResult.enquiry;
  const outcome = txResult.alloc;

  if (outcome.status === "PENDING_ALLOCATION") {
    const withService = await prisma.enquiry.findUniqueOrThrow({
      where: { id: enquiry.id },
      include: { service: true },
    });
    return { kind: "PENDING", enquiry: withService, reason: outcome.reason };
  }

  // ---- Phase 2: best-effort notifications (after commit, cannot lose lead) -
  const withService = await prisma.enquiry.findUniqueOrThrow({
    where: { id: enquiry.id },
    include: { service: true },
  });
  const assignments = await prisma.leadAssignment.findMany({
    where: { enquiryId: enquiry.id },
    include: { provider: true },
  });

  const notifications = await Promise.all(
    assignments.map(async (a) => {
      const result = await sendProviderNotification({
        enquiry: withService,
        provider: a.provider,
        forceFailure: opts.forceNotificationFailure,
      });
      await recordNotificationOutcome(a.id, result);
      return {
        providerId: a.provider.id,
        providerCode: a.provider.code,
        providerName: a.provider.name,
        ok: result.ok,
        error: result.error ?? null,
        simulated: result.simulated ?? false,
      };
    }),
  );

  return { kind: "CREATED", enquiry: withService, assigned: outcome.assigned, notifications };
}
