// Read-layer queries for the provider dashboard, the SSE live feed and the
// test panel. Everything is computed straight from the database.

import { prisma } from "./prisma";
import { maxDate, monthStartUTC } from "./time";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "./constants";
import type { Prisma } from "../generated/prisma/client";

export interface ProviderSummary {
  id: string;
  code: string;
  name: string;
  email: string;
  isActive: boolean;
  monthlyQuota: number;
  subscriptionStatus: string;
  services: { code: string; name: string }[];
  used: number;
  remaining: number;
  totalAssigned: number;
  lastAssignedAt: string | null;
}

export async function getProviderSummaries(): Promise<ProviderSummary[]> {
  const providers = await prisma.provider.findMany({
    include: {
      services: { include: { service: true } },
      assignments: { select: { createdAt: true } },
    },
    orderBy: { code: "asc" },
  });

  const monthStart = monthStartUTC();

  return providers.map((p) => {
    const boundary = maxDate(monthStart, p.quotaResetAt);
    let used = 0;
    let last: Date | null = null;
    for (const a of p.assignments) {
      if (!last || a.createdAt > last) last = a.createdAt;
      if (a.createdAt >= boundary) used += 1;
    }
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      email: p.email,
      isActive: p.isActive,
      monthlyQuota: p.monthlyQuota,
      subscriptionStatus: p.subscriptionStatus,
      services: p.services.map((s) => ({ code: s.service.code, name: s.service.name })),
      used,
      remaining: Math.max(0, p.monthlyQuota - used),
      totalAssigned: p.assignments.length,
      lastAssignedAt: last ? last.toISOString() : null,
    };
  });
}

export interface LeadRow {
  id: string;
  enquiryId: string;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceCode: string;
  serviceName: string;
  description: string;
  receivedAt: string;
  notificationStatus: string;
  notificationError: string | null;
  notificationAttempts: number;
}

export interface LeadsPage {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  leads: LeadRow[];
}

export interface LeadsQuery {
  search?: string;
  serviceCode?: string;
  page?: number;
  pageSize?: number;
}

export async function getProviderLeads(providerId: string, query: LeadsQuery): Promise<LeadsPage | null> {
  const provider = await prisma.provider.findUnique({ where: { id: providerId }, select: { id: true } });
  if (!provider) return null;

  const page = Math.max(1, Math.floor(query.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(query.pageSize ?? DEFAULT_PAGE_SIZE)));
  const search = query.search?.trim();

  const enquiryWhere: Prisma.EnquiryWhereInput = {};
  if (query.serviceCode) enquiryWhere.service = { code: query.serviceCode };
  if (search) {
    enquiryWhere.OR = [
      { customerName: { contains: search, mode: "insensitive" } },
      { mobileNumber: { contains: search } },
      { city: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
    ];
  }

  const where: Prisma.LeadAssignmentWhereInput = {
    providerId,
    ...(Object.keys(enquiryWhere).length > 0 ? { enquiry: enquiryWhere } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.leadAssignment.count({ where }),
    prisma.leadAssignment.findMany({
      where,
      include: { enquiry: { include: { service: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    leads: rows.map((a) => ({
      id: a.id,
      enquiryId: a.enquiryId,
      customerName: a.enquiry.customerName,
      mobileNumber: a.enquiry.mobileNumber,
      city: a.enquiry.city,
      serviceCode: a.enquiry.service.code,
      serviceName: a.enquiry.service.name,
      description: a.enquiry.description,
      receivedAt: a.createdAt.toISOString(),
      notificationStatus: a.notificationStatus,
      notificationError: a.notificationError,
      notificationAttempts: a.notificationAttempts,
    })),
  };
}

export interface LiveSnapshot {
  providers: {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    subscriptionStatus: string;
    services: { code: string; name: string }[];
    used: number;
    remaining: number;
    totalAssigned: number;
    lastAssignedAt: string | null;
  }[];
  pendingAllocations: number;
  failedNotifications: number;
  totalLeads: number;
}

/** Compact state pushed to the dashboard over SSE — compared for equality so
 *  clients only receive payloads when something actually changed. */
export async function getLiveSnapshot(): Promise<LiveSnapshot> {
  const summaries = await getProviderSummaries();
  const [pendingAllocations, failedNotifications, totalLeads] = await Promise.all([
    prisma.enquiry.count({ where: { status: "PENDING_ALLOCATION" } }),
    prisma.leadAssignment.count({ where: { notificationStatus: "FAILED" } }),
    prisma.leadAssignment.count(),
  ]);

  return {
    providers: summaries.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      isActive: s.isActive,
      subscriptionStatus: s.subscriptionStatus,
      services: s.services,
      used: s.used,
      remaining: s.remaining,
      totalAssigned: s.totalAssigned,
      lastAssignedAt: s.lastAssignedAt,
    })),
    pendingAllocations,
    failedNotifications,
    totalLeads,
  };
}
