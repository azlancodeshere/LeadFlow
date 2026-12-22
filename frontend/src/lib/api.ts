// Thin typed client for the Prowider API (Express backend).

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, data: Record<string, unknown>) {
    super(typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit & { token?: string },
): Promise<T> {
  const { token, headers, ...rest } = init ?? {};
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "x-test-token": token } : {}),
      ...(headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

// ---------------------------------------------------------------------------
// Types (mirror backend responses)
// ---------------------------------------------------------------------------

export interface ServiceRef {
  code: string;
  name: string;
}

export interface ProviderSummary {
  id: string;
  code: string;
  name: string;
  email: string;
  isActive: boolean;
  monthlyQuota: number;
  subscriptionStatus: string;
  services: ServiceRef[];
  used: number;
  remaining: number;
  totalAssigned: number;
  lastAssignedAt: string | null;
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

export interface LiveSnapshot {
  providers: {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    subscriptionStatus: string;
    services?: ServiceRef[];
    used: number;
    remaining: number;
    totalAssigned: number;
    lastAssignedAt: string | null;
  }[];
  pendingAllocations: number;
  failedNotifications: number;
  totalLeads: number;
}

export interface EnquiryResponse {
  status: "ALLOCATED" | "PENDING_ALLOCATION";
  message?: string;
  enquiry: {
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    description: string;
    status: string;
    pendingReason: string | null;
    createdAt: string;
    service: ServiceRef;
  };
  assignedProviders?: { id: string; code: string; name: string }[];
  notifications?: {
    providerCode: string;
    providerName: string;
    ok: boolean;
    error: string | null;
    simulated: boolean;
  }[];
}
