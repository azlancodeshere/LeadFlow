// Static configuration: services, providers and the lead-allocation rules.
// These mirror the assignment spec exactly.

export const SERVICES = [
  { code: "SERVICE_1", name: "Service 1", description: "Enquiry for Service 1" },
  { code: "SERVICE_2", name: "Service 2", description: "Enquiry for Service 2" },
  { code: "SERVICE_3", name: "Service 3", description: "Enquiry for Service 3" },
] as const;

export const PROVIDERS = [
  { code: "PROVIDER_1", name: "Provider 1", email: "provider1@prowider.test", services: ["SERVICE_1", "SERVICE_3"] },
  { code: "PROVIDER_2", name: "Provider 2", email: "provider2@prowider.test", services: ["SERVICE_1", "SERVICE_3"] },
  { code: "PROVIDER_3", name: "Provider 3", email: "provider3@prowider.test", services: ["SERVICE_1", "SERVICE_3"] },
  { code: "PROVIDER_4", name: "Provider 4", email: "provider4@prowider.test", services: ["SERVICE_1", "SERVICE_3"] },
  { code: "PROVIDER_5", name: "Provider 5", email: "provider5@prowider.test", services: ["SERVICE_2", "SERVICE_3"] },
  { code: "PROVIDER_6", name: "Provider 6", email: "provider6@prowider.test", services: ["SERVICE_2", "SERVICE_3"] },
  { code: "PROVIDER_7", name: "Provider 7", email: "provider7@prowider.test", services: ["SERVICE_2", "SERVICE_3"] },
  { code: "PROVIDER_8", name: "Provider 8", email: "provider8@prowider.test", services: ["SERVICE_2", "SERVICE_3"] },
] as const;

export interface AllocationRule {
  /** Persistent rotation state key (stored in RotationCursor). */
  poolKey: string;
  /** Providers that must receive every lead of this service. */
  mandatory: string[];
  /** Remaining providers, rotated fairly. */
  rotating: string[];
  /** How many rotating providers must be picked. */
  take: number;
}

/**
 * Allocation rules:
 *  - Service 1: Provider 1 mandatory + 2 of {2, 3, 4}
 *  - Service 2: Provider 5 mandatory + 2 of {6, 7, 8}
 *  - Service 3: Providers 1 and 4 mandatory + 1 of {2, 3, 5, 6, 7, 8}
 * Every lead ends up with exactly 3 providers.
 */
export const ALLOCATION_RULES: Record<string, AllocationRule> = {
  SERVICE_1: {
    poolKey: "ROT_S1",
    mandatory: ["PROVIDER_1"],
    rotating: ["PROVIDER_2", "PROVIDER_3", "PROVIDER_4"],
    take: 2,
  },
  SERVICE_2: {
    poolKey: "ROT_S2",
    mandatory: ["PROVIDER_5"],
    rotating: ["PROVIDER_6", "PROVIDER_7", "PROVIDER_8"],
    take: 2,
  },
  SERVICE_3: {
    poolKey: "ROT_S3",
    mandatory: ["PROVIDER_1", "PROVIDER_4"],
    rotating: ["PROVIDER_2", "PROVIDER_3", "PROVIDER_5", "PROVIDER_6", "PROVIDER_7", "PROVIDER_8"],
    take: 1,
  },
};

export const MONTHLY_QUOTA = 10;
export const DEFAULT_PAGE_SIZE = 5;
export const MAX_PAGE_SIZE = 50;
