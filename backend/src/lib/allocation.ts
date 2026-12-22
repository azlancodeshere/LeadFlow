// ---------------------------------------------------------------------------
// Core lead-distribution engine.
//
// Runs entirely inside the caller's transaction so an enquiry and its
// assignments are committed atomically — there is no way to end up with a
// saved enquiry that has half of its providers assigned.
//
// Concurrency strategy:
//   1. Candidate provider rows are locked one-by-one with SELECT ... FOR UPDATE
//      in sorted-code order. Sorted acquisition means concurrent transactions
//      acquire the same locks in the same order → no deadlocks, and no two
//      transactions can pass the quota check for the same provider at once.
//   2. The rotation cursor row is locked after the provider rows (same global
//      order everywhere) so rotation stays fair under parallel submissions.
//   3. lead_assignments has a UNIQUE(enquiry_id, provider_id) constraint as a
//      second line of defence against duplicate assignments.
// ---------------------------------------------------------------------------

import { ALLOCATION_RULES } from "./constants";
import { maxDate, monthStartUTC } from "./time";
import type { Tx } from "./prisma";

export type AllocationOutcome =
  | { status: "ALLOCATED"; assigned: { id: string; code: string; name: string }[] }
  | { status: "PENDING_ALLOCATION"; reason: string };

interface LockedProvider {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  monthlyQuota: number;
  quotaResetAt: Date;
}

export async function allocateEnquiry(tx: Tx, enquiryId: string, serviceCode: string): Promise<AllocationOutcome> {
  const rule = ALLOCATION_RULES[serviceCode];
  if (!rule) {
    return { status: "PENDING_ALLOCATION", reason: `No allocation rule defined for service "${serviceCode}".` };
  }

  const candidateCodes = Array.from(new Set([...rule.mandatory, ...rule.rotating])).sort();

  // ---- 1. Lock candidate providers (deterministic order) --------------------
  const locked: LockedProvider[] = [];
  for (const code of candidateCodes) {
    const rows = await tx.$queryRaw<LockedProvider[]>`
      SELECT id, code, name, "isActive", "monthlyQuota", "quotaResetAt"
      FROM "providers"
      WHERE code = ${code}
      FOR UPDATE`;
    if (rows[0]) locked.push(rows[0]);
  }
  const byCode = new Map(locked.map((p) => [p.code, p]));
  const byId = new Map(locked.map((p) => [p.id, p]));

  // ---- 2. Monthly usage per provider --------------------------------------
  const monthStart = monthStartUTC();
  const assignments = await tx.leadAssignment.findMany({
    where: { providerId: { in: locked.map((p) => p.id) }, createdAt: { gte: monthStart } },
    select: { providerId: true, createdAt: true },
  });
  const used = new Map<string, number>(locked.map((p) => [p.code, 0]));
  for (const a of assignments) {
    const p = byId.get(a.providerId);
    if (!p) continue;
    // Assignments created after quotaResetAt count against the quota.
    // quotaResetAt is moved forward by a successful payment (= quota reset to 10).
    if (a.createdAt >= maxDate(monthStart, p.quotaResetAt)) {
      used.set(p.code, (used.get(p.code) ?? 0) + 1);
    }
  }

  const hasCapacity = (p: LockedProvider): boolean =>
    p.isActive && (used.get(p.code) ?? 0) < p.monthlyQuota;

  // ---- 3. Mandatory providers — all-or-nothing ----------------------------
  for (const code of rule.mandatory) {
    const p = byCode.get(code);
    if (!p) {
      return { status: "PENDING_ALLOCATION", reason: `Mandatory provider "${code}" is missing from the database.` };
    }
    if (!p.isActive) {
      return { status: "PENDING_ALLOCATION", reason: `Mandatory provider ${p.name} (${code}) is inactive.` };
    }
    if (!hasCapacity(p)) {
      return {
        status: "PENDING_ALLOCATION",
        reason: `Mandatory provider ${p.name} (${code}) has exhausted its monthly quota (${p.monthlyQuota}/${p.monthlyQuota}).`,
      };
    }
  }

  // ---- 4. Fair rotation among the remaining providers ---------------------
  const pool = rule.rotating;
  const cursorRows = await tx.$queryRaw<{ cursor: number }[]>`
    SELECT cursor FROM "rotation_cursors" WHERE "poolKey" = ${rule.poolKey} FOR UPDATE`;
  const start = cursorRows[0] ? ((cursorRows[0].cursor % pool.length) + pool.length) % pool.length : 0;

  const selected: LockedProvider[] = [];
  let examined = 0;
  for (let i = 0; i < pool.length && selected.length < rule.take; i++) {
    const code = pool[(start + i) % pool.length];
    examined += 1;
    const p = byCode.get(code);
    if (p && hasCapacity(p)) selected.push(p);
  }

  if (selected.length < rule.take) {
    // Never partially allocate — record why and leave the enquiry pending.
    const eligible = pool.filter((c) => {
      const p = byCode.get(c);
      return p !== undefined && hasCapacity(p);
    });
    return {
      status: "PENDING_ALLOCATION",
      reason:
        `Only ${selected.length} of ${rule.take} rotating providers are eligible for ${serviceCode} ` +
        `(providers must be active and have quota left). Eligible now: ${eligible.join(", ") || "none"}.`,
    };
  }

  const newCursor = (start + examined) % pool.length;
  await tx.$executeRaw`
    UPDATE "rotation_cursors" SET cursor = ${newCursor}, "updatedAt" = now()
    WHERE "poolKey" = ${rule.poolKey}`;

  // ---- 5. Insert assignments atomically -----------------------------------
  const finalProviders = [
    ...rule.mandatory.map((c) => byCode.get(c)!),
    ...selected,
  ];
  await tx.leadAssignment.createMany({
    data: finalProviders.map((p) => ({ enquiryId, providerId: p.id })),
  });
  await tx.enquiry.update({ where: { id: enquiryId }, data: { status: "ALLOCATED" } });

  return {
    status: "ALLOCATED",
    assigned: finalProviders.map((p) => ({ id: p.id, code: p.code, name: p.name })),
  };
}
