// Provider e-mail notifications.
//
// Delivery is best-effort and never blocks or rolls back the lead itself:
// the enquiry + assignments are committed first, then the notification is
// attempted. Failures are recorded on the assignment (notificationStatus =
// FAILED + error) and can be retried from /test-tools without ever creating
// duplicate assignments.

import { prisma } from "./prisma";
import type { Enquiry, Provider, Service } from "../generated/prisma/client";

export interface NotificationResult {
  ok: boolean;
  error?: string;
  simulated?: boolean;
}

interface NotifyInput {
  enquiry: Enquiry & { service: Service };
  provider: Provider;
  /** Test-tools switch: simulate a delivery failure for this assignment. */
  forceFailure?: boolean;
}

export async function sendProviderNotification(input: NotifyInput): Promise<NotificationResult> {
  const { enquiry, provider } = input;

  if (input.forceFailure) {
    return { ok: false, error: "Simulated SMTP delivery failure (forced by test tools)." };
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (apiKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM ?? "Prowider <onboarding@resend.dev>",
          to: [provider.email],
          subject: `New ${enquiry.service.name} lead — ${enquiry.customerName} (${enquiry.city})`,
          text: [
            `You have received a new lead.`,
            ``,
            `Customer: ${enquiry.customerName}`,
            `Mobile:   ${enquiry.mobileNumber}`,
            `City:     ${enquiry.city}`,
            `Service:  ${enquiry.service.name}`,
            `Details:  ${enquiry.description}`,
            `Received: ${enquiry.createdAt.toISOString()}`,
          ].join("\n"),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        return { ok: false, error: `Resend API returned ${res.status}: ${body.slice(0, 300)}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `Notification request failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  // No API key configured → simulated successful delivery.
  return { ok: true, simulated: true };
}

/** Persist the outcome of a notification attempt on the assignment row. */
export async function recordNotificationOutcome(
  assignmentId: string,
  result: NotificationResult,
): Promise<void> {
  await prisma.leadAssignment.update({
    where: { id: assignmentId },
    data: {
      notificationStatus: result.ok ? "SENT" : "FAILED",
      notificationError: result.ok ? null : (result.error ?? "Unknown error"),
      notificationAttempts: { increment: 1 },
      notifiedAt: result.ok ? new Date() : null,
    },
  });
}
