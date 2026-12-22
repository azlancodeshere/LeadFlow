"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  API_BASE,
  apiFetch,
  type LeadsPage,
  type LiveSnapshot,
  type ProviderSummary,
} from "@/lib/api";
import { Badge, Button, MetricCard, ServiceBadge } from "@/components/ui";
import {
  IconAlert,
  IconChevronLeft,
  IconChevronRight,
  IconMapPin,
  IconPhone,
  IconSearch,
  IconSend,
} from "@/components/icons";

type LiveStatus = "connecting" | "live" | "offline";
type PoolFilter = "all" | "s1" | "s2" | "exhausted" | "inactive";

const SERVICE_FILTERS = [
  { code: "", label: "All services" },
  { code: "SERVICE_1", label: "Service 1" },
  { code: "SERVICE_2", label: "Service 2" },
  { code: "SERVICE_3", label: "Service 3" },
];

const POOL_TABS: { key: PoolFilter; label: string }[] = [
  { key: "all", label: "All 8" },
  { key: "s1", label: "P1–P4" },
  { key: "s2", label: "P5–P8" },
  { key: "exhausted", label: "Quota Full" },
  { key: "inactive", label: "Inactive" },
];

export default function DashboardPage() {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [live, setLive] = useState<LiveStatus>("connecting");
  const [pendingAllocations, setPendingAllocations] = useState(0);
  const [failedNotifications, setFailedNotifications] = useState(0);
  const [totalLeads, setTotalLeads] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [poolFilter, setPoolFilter] = useState<PoolFilter>("all");
  const [refreshKeys, setRefreshKeys] = useState<Record<string, number>>({});
  const [flashKeys, setFlashKeys] = useState<Record<string, number>>({});

  const prevProvidersRef = useRef<Map<string, ProviderSummary>>(new Map());
  const prevFailedRef = useRef<number | null>(null);

  const applySnapshot = useCallback((snapshot: LiveSnapshot) => {
    const prevMap = prevProvidersRef.current;
    const isInitialSync = prevMap.size === 0;
    const changed = new Set<string>();
    const newlyAssigned = new Set<string>();

    const failedChanged =
      prevFailedRef.current !== null &&
      prevFailedRef.current !== snapshot.failedNotifications;

    const merged: ProviderSummary[] = snapshot.providers.map((next) => {
      const prevP = prevMap.get(next.id);
      if (prevP) {
        const assignmentAdded =
          prevP.totalAssigned !== next.totalAssigned ||
          prevP.lastAssignedAt !== next.lastAssignedAt;
        const quotaChanged = prevP.used !== next.used;
        if (assignmentAdded || quotaChanged || failedChanged) {
          changed.add(next.id);
        }
        if (next.totalAssigned > prevP.totalAssigned && !isInitialSync) {
          newlyAssigned.add(next.id);
        }
      }
      return {
        ...(prevP ?? {}),
        ...next,
        email: prevP?.email ?? "",
        monthlyQuota: prevP?.monthlyQuota ?? 10,
        services: next.services ?? prevP?.services ?? [],
      } as ProviderSummary;
    });

    prevProvidersRef.current = new Map(merged.map((p) => [p.id, p]));
    prevFailedRef.current = snapshot.failedNotifications;

    setProviders(merged);
    setPendingAllocations(snapshot.pendingAllocations);
    setFailedNotifications(snapshot.failedNotifications);
    setTotalLeads(snapshot.totalLeads);
    setLastSync(new Date().toLocaleTimeString());
    setLoading(false);

    if (changed.size > 0) {
      setRefreshKeys((keys) => {
        const next = { ...keys };
        for (const id of changed) next[id] = (next[id] ?? 0) + 1;
        return next;
      });
    }
    if (newlyAssigned.size > 0) {
      setFlashKeys((keys) => {
        const next = { ...keys };
        for (const id of newlyAssigned) next[id] = Date.now();
        return next;
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;

    async function initial() {
      try {
        const res = await apiFetch<{ providers: ProviderSummary[] }>("/api/providers");
        if (cancelled) return;
        prevProvidersRef.current = new Map(res.providers.map((p) => [p.id, p]));
        setProviders(res.providers);
        setTotalLeads(res.providers.reduce((acc, p) => acc + p.totalAssigned, 0));
        setLastSync(new Date().toLocaleTimeString());
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load providers");
        setLoading(false);
      }
    }
    void initial();

    const source = new EventSource(`${API_BASE}/api/events/leads`);
    source.onmessage = (event) => {
      try {
        applySnapshot(JSON.parse(event.data) as LiveSnapshot);
        setLive("live");
        setError(null);
      } catch {
        /* ignore malformed frames */
      }
    };
    source.onerror = () => {
      setLive("offline");
      if (!fallbackTimer) {
        fallbackTimer = setInterval(() => {
          void apiFetch<{ providers: ProviderSummary[] }>("/api/providers")
            .then((res) => {
              prevProvidersRef.current = new Map(res.providers.map((p) => [p.id, p]));
              setProviders(res.providers);
              setLastSync(new Date().toLocaleTimeString());
            })
            .catch(() => undefined);
        }, 10_000);
      }
    };
    source.onopen = () => {
      setLive("live");
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };

    return () => {
      cancelled = true;
      if (fallbackTimer) clearInterval(fallbackTimer);
      source.close();
    };
  }, [applySnapshot]);

  const metrics = useMemo(() => {
    const activeCount = providers.filter((p) => p.isActive).length;
    const totalRemaining = providers.reduce((acc, p) => acc + p.remaining, 0);
    const totalQuota = providers.reduce((acc, p) => acc + p.monthlyQuota, 0);
    const exhaustedCount = providers.filter((p) => p.remaining <= 0).length;
    return { activeCount, totalRemaining, totalQuota, exhaustedCount };
  }, [providers]);

  const filteredProviders = useMemo(() => {
    switch (poolFilter) {
      case "s1":
        return providers.filter((p) =>
          ["PROVIDER_1", "PROVIDER_2", "PROVIDER_3", "PROVIDER_4"].includes(p.code),
        );
      case "s2":
        return providers.filter((p) =>
          ["PROVIDER_5", "PROVIDER_6", "PROVIDER_7", "PROVIDER_8"].includes(p.code),
        );
      case "exhausted":
        return providers.filter((p) => p.remaining <= 0);
      case "inactive":
        return providers.filter((p) => !p.isActive);
      default:
        return providers;
    }
  }, [providers, poolFilter]);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Provider Board
            </h1>
            <LiveBadge status={live} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            All 8 providers with live quotas and lead lists
            {lastSync ? ` · synced ${lastSync}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/request-service"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3.5 text-xs font-semibold text-white transition hover:bg-blue-800"
          >
            <IconSend className="h-3.5 w-3.5" />
            New Enquiry
          </Link>
          <Link
            href="/test-tools"
            className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Workbench
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <MetricCard label="Total Leads" value={totalLeads} sub="All assignments" />
        <MetricCard
          label="Active"
          value={`${metrics.activeCount}/${providers.length || 8}`}
          sub={metrics.exhaustedCount > 0 ? `${metrics.exhaustedCount} exhausted` : "All eligible"}
          tone={metrics.activeCount === 8 ? "green" : "amber"}
        />
        <MetricCard
          label="Open Slots"
          value={`${metrics.totalRemaining}/${metrics.totalQuota || 80}`}
          sub="Monthly capacity"
          tone={metrics.totalRemaining === 0 ? "red" : "indigo"}
        />
        <MetricCard
          label="Pending"
          value={pendingAllocations}
          sub={pendingAllocations > 0 ? "Needs review" : "Queue clear"}
          tone={pendingAllocations > 0 ? "amber" : "neutral"}
        />
        <MetricCard
          label="Failed Emails"
          value={failedNotifications}
          sub={failedNotifications > 0 ? "Retry available" : "All sent"}
          tone={failedNotifications > 0 ? "red" : "neutral"}
        />
      </div>

      {/* Filter Bar */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-md border border-slate-200 bg-white p-1">
          {POOL_TABS.map((tab) => {
            const active = poolFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setPoolFilter(tab.key)}
                className={`cursor-pointer rounded px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-blue-700 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <span className="font-mono text-xs text-slate-500">
          {filteredProviders.length}/{providers.length} shown
        </span>
      </div>

      {error ? (
        <div className="mt-5 flex items-start gap-2.5 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800">
          <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-bold">API connection error</p>
            <p className="mt-0.5">
              {error} — expected at <code className="font-mono">{API_BASE}</code>
            </p>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-72 animate-pulse rounded-lg border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : filteredProviders.length === 0 ? (
        <div className="mt-5 rounded-lg border border-dashed border-slate-300 bg-white p-12 text-center">
          <p className="text-sm text-slate-600">No providers match this filter.</p>
          <button
            type="button"
            onClick={() => setPoolFilter("all")}
            className="mt-2 cursor-pointer text-xs font-semibold text-blue-700 hover:underline"
          >
            Reset filter
          </button>
        </div>
      ) : (
        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          {filteredProviders.map((p) => (
            <ProviderCard
              key={p.id}
              summary={p}
              refreshKey={refreshKeys[p.id] ?? 0}
              flashKey={flashKeys[p.id] ?? 0}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function LiveBadge({ status }: { status: LiveStatus }) {
  if (status === "live") {
    return (
      <Badge tone="green" dot>
        Live SSE
      </Badge>
    );
  }
  if (status === "connecting") return <Badge>Connecting</Badge>;
  return (
    <Badge tone="amber" dot>
      Reconnecting
    </Badge>
  );
}

function SegmentedMeter({ used, total }: { used: number; total: number }) {
  const safeTotal = Math.min(Math.max(total, 1), 20);
  const exhausted = used >= total;
  const high = used / Math.max(total, 1) >= 0.7;
  return (
    <div className="flex gap-1" aria-label={`${used} of ${total} quota used`}>
      {Array.from({ length: safeTotal }).map((_, i) => {
        const filled = i < used;
        const cls = !filled
          ? "bg-slate-200"
          : exhausted
            ? "bg-red-500"
            : high
              ? "bg-orange-500"
              : "bg-blue-600";
        return <span key={i} className={`h-2 flex-1 rounded-[2px] ${cls}`} />;
      })}
    </div>
  );
}

function ProviderCard({
  summary,
  refreshKey,
  flashKey,
}: {
  summary: ProviderSummary;
  refreshKey: number;
  flashKey: number;
}) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [service, setService] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LeadsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (service) params.set("service", service);
      params.set("page", String(page));
      params.set("pageSize", "5");
      const res = await apiFetch<LeadsPage>(`/api/providers/${summary.id}/leads?${params.toString()}`);
      if (id === requestId.current) setData(res);
    } catch (e) {
      if (id === requestId.current) setErr(e instanceof Error ? e.message : "Failed to load leads");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [summary.id, debouncedSearch, service, page]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, refreshKey]);

  const exhausted = summary.remaining <= 0;
  const startIdx = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIdx = data ? Math.min(data.page * data.pageSize, data.total) : 0;

  return (
    <section
      key={flashKey ? `${summary.id}-${flashKey}` : summary.id}
      className={`flex flex-col overflow-hidden rounded-lg border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
        flashKey > 0 ? "animate-lead-flash" : ""
      }`}
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 items-center justify-center rounded bg-slate-900 px-1.5 font-mono text-[10px] font-bold text-white">
              {summary.code.replace("PROVIDER_", "P")}
            </span>
            <h2 className="font-[family-name:var(--font-display)] text-sm font-bold text-slate-900">
              {summary.name}
            </h2>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(summary.services ?? []).map((s) => (
              <ServiceBadge key={s.code} code={s.code} name={s.name} />
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={summary.isActive ? "green" : "red"} dot>
            {summary.isActive ? "Active" : "Inactive"}
          </Badge>
          <Badge tone={summary.subscriptionStatus === "ACTIVE" ? "blue" : "neutral"}>
            {summary.subscriptionStatus === "ACTIVE" ? "Subscribed" : "No Plan"}
          </Badge>
        </div>
      </div>

      {/* Quota Stats */}
      <div className="border-b border-slate-200/70 px-4 py-3">
        <div className="grid grid-cols-4 gap-2 text-left">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Quota</p>
            <p className="tabular font-[family-name:var(--font-display)] text-base font-bold text-slate-900">
              {summary.monthlyQuota}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Used</p>
            <p className="tabular font-[family-name:var(--font-display)] text-base font-bold text-slate-900">
              {summary.used}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Left</p>
            <p
              className={`tabular font-[family-name:var(--font-display)] text-base font-bold ${
                exhausted ? "text-red-600" : "text-blue-700"
              }`}
            >
              {summary.remaining}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total</p>
            <p className="tabular font-[family-name:var(--font-display)] text-base font-bold text-slate-700">
              {summary.totalAssigned}
            </p>
          </div>
        </div>
        <div className="mt-2">
          <SegmentedMeter used={summary.used} total={summary.monthlyQuota} />
        </div>
      </div>

      {/* Search Controls */}
      <div className="flex flex-wrap gap-2 px-4 pt-3">
        <div className="relative min-w-0 flex-1">
          <IconSearch className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            className="block h-8 w-full rounded-md border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            placeholder="Search name, mobile, city…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={`Search leads for ${summary.name}`}
          />
        </div>
        <select
          className="h-8 w-32 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-700 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
          value={service}
          onChange={(e) => {
            setService(e.target.value);
            setPage(1);
          }}
          aria-label={`Filter by service for ${summary.name}`}
        >
          {SERVICE_FILTERS.map((f) => (
            <option key={f.code} value={f.code}>
              {f.label}
            </option>
          ))}
        </select>
      </div>

      {/* Lead Rows */}
      <div className="flex-1 p-4 pt-3">
        <div className="overflow-hidden rounded-md border border-slate-200">
          {loading && !data ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-12 animate-pulse rounded bg-slate-100" />
              ))}
            </div>
          ) : err ? (
            <div className="p-3 text-xs text-red-600">{err}</div>
          ) : !data || data.leads.length === 0 ? (
            <div className="px-4 py-7 text-center text-xs text-slate-500">
              No leads{debouncedSearch || service ? " match your filters." : " received yet."}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.leads.map((lead) => (
                <li key={lead.id} className="px-3.5 py-2.5 transition hover:bg-slate-50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        {lead.customerName}
                      </span>
                      <ServiceBadge code={lead.serviceCode} name={lead.serviceName} />
                    </div>
                    <span className="tabular inline-flex items-center gap-1 font-mono text-[11px] text-slate-600">
                      <IconPhone className="h-3 w-3 text-slate-400" />
                      {lead.mobileNumber}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">
                    {lead.description}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1">
                        <IconMapPin className="h-3 w-3 text-slate-400" />
                        {lead.city}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="tabular">
                        {new Date(lead.receivedAt).toLocaleString()}
                      </span>
                    </div>
                    <Badge
                      tone={
                        lead.notificationStatus === "SENT"
                          ? "green"
                          : lead.notificationStatus === "FAILED"
                            ? "red"
                            : "amber"
                      }
                      dot
                    >
                      {lead.notificationStatus === "SENT"
                        ? "Sent"
                        : lead.notificationStatus === "FAILED"
                          ? "Failed"
                          : "Pending"}
                    </Badge>
                  </div>
                  {lead.notificationStatus === "FAILED" && lead.notificationError ? (
                    <p className="mt-1.5 flex items-center gap-1.5 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700">
                      <IconAlert className="h-3 w-3 shrink-0" />
                      {lead.notificationError}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between border-t border-slate-200/80 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-500">
        <span className="tabular font-medium">
          {data && data.total > 0 ? `${startIdx}–${endIdx} of ${data.total}` : "0 leads"}
        </span>
        {data && data.totalPages > 1 ? (
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              disabled={data.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <IconChevronLeft className="h-3.5 w-3.5" />
              Prev
            </Button>
            <span className="tabular px-1 font-semibold text-slate-700">
              {data.page}/{data.totalPages}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={data.page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
              <IconChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : (
          <span className="text-slate-400">Page 1/1</span>
        )}
      </div>
    </section>
  );
}
