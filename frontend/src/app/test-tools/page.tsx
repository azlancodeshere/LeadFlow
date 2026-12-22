"use client";

import { useCallback, useEffect, useState } from "react";
import { API_BASE, apiFetch, type ProviderSummary } from "@/lib/api";
import { Badge, Button, inputClass, MetricCard, Panel } from "@/components/ui";
import { IconAlert, IconBolt, IconCard, IconCheck, IconCopy, IconLock, IconRefresh } from "@/components/icons";

const TOKEN_KEY = "prowider_test_token";
const IS_LOCAL_API =
  API_BASE.includes("localhost") || API_BASE.includes("127.0.0.1");

interface GenerateResult {
  requested: number;
  created: number;
  duplicates: number;
  pendingAllocation: number;
  errors: number;
  notificationsFailed: number;
  durationMs: number;
  byProvider: Record<string, number>;
  pendingReasons: string[];
  failures: { index: number; error: string }[];
}

interface PaymentResult {
  mode: string;
  paymentId?: string;
  providerCode?: string;
  result?: { status: number; body: Record<string, unknown> };
  firstDelivery?: { status: number; body: Record<string, unknown> };
  secondDelivery?: { status: number; body: Record<string, unknown> };
  passed?: boolean;
  note?: string;
}

interface StatusResult {
  providers: ProviderSummary[];
  pendingAllocations: {
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceCode: string;
    reason: string | null;
    createdAt: string;
  }[];
  failedNotifications: {
    id: string;
    providerCode: string;
    providerName: string;
    customerName: string;
    mobileNumber: string;
    serviceCode: string;
    error: string | null;
    attempts: number;
    createdAt: string;
  }[];
  payments: {
    id: string;
    providerCode: string;
    amountCents: number;
    status: string;
    failureReason: string | null;
    createdAt: string;
  }[];
  webhookEvents: {
    id: string;
    eventId: string | null;
    claimedEventId: string | null;
    type: string;
    signatureValid: boolean;
    outcome: string;
    receivedAt: string;
  }[];
  rotationCursors?: {
    poolKey: string;
    cursor: number;
    updatedAt: string;
  }[];
  counts: { enquiries: number; assignments: number };
}

const POOL_META: Record<string, { label: string; pool: string; take: number }> = {
  ROT_S1: { label: "Service 1", pool: "P2, P3, P4", take: 2 },
  ROT_S2: { label: "Service 2", pool: "P6, P7, P8", take: 2 },
  ROT_S3: { label: "Service 3", pool: "P2, P3, P5, P6, P7, P8", take: 1 },
};

function JsonConsole({ data, title = "response.json" }: { data: unknown; title?: string }) {
  const [copied, setCopied] = useState(false);
  const formatted = JSON.stringify(data, null, 2);

  return (
    <div className="mt-4 overflow-hidden rounded-md border border-slate-800 bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2">
        <span className="font-mono text-[11px] font-medium text-slate-400">{title}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(formatted);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          {copied ? <IconCheck className="h-3 w-3 text-emerald-400" /> : <IconCopy className="h-3 w-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="max-h-72 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
        {formatted}
      </pre>
    </div>
  );
}

export default function TestToolsPage() {
  const [token, setToken] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [genResult, setGenResult] = useState<GenerateResult | null>(null);
  const [genBusy, setGenBusy] = useState<string | null>(null);
  const [genService, setGenService] = useState<string>("");
  const [forceNotifFailure, setForceNotifFailure] = useState(false);

  const [payResult, setPayResult] = useState<PaymentResult | null>(null);
  const [payBusy, setPayBusy] = useState<string | null>(null);
  const [payProvider, setPayProvider] = useState("PROVIDER_1");

  const [status, setStatus] = useState<StatusResult | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [retryBusy, setRetryBusy] = useState<string | null>(null);
  const [retryResult, setRetryResult] = useState<Record<string, unknown> | null>(null);
  const [toggleBusyCode, setToggleBusyCode] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const saved = sessionStorage.getItem(TOKEN_KEY);
      if (saved) {
        setToken(saved);
        setUnlocked(true);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const loadStatus = useCallback(async (tok: string) => {
    setStatusBusy(true);
    try {
      const res = await apiFetch<StatusResult>("/api/test/status", { token: tok });
      setStatus(res);
    } catch (err) {
      setBanner({ tone: "err", text: err instanceof Error ? err.message : "Failed to load status" });
    } finally {
      setStatusBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    const t = setTimeout(() => void loadStatus(token), 0);
    return () => clearTimeout(t);
  }, [unlocked, token, loadStatus]);

  function unlock() {
    setTokenError(null);
    const t = tokenInput.trim();
    if (!t) {
      setTokenError("Enter the access token.");
      return;
    }
    setUnlocking(true);
    apiFetch<StatusResult>("/api/test/status", { token: t })
      .then((res) => {
        sessionStorage.setItem(TOKEN_KEY, t);
        setToken(t);
        setStatus(res);
        setUnlocked(true);
      })
      .catch((err) => {
        setTokenError(err instanceof Error ? err.message : "Invalid token");
      })
      .finally(() => setUnlocking(false));
  }

  function lock() {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    setTokenInput("");
    setUnlocked(false);
    setStatus(null);
    setBanner(null);
  }

  async function runGenerate(count: number) {
    setGenBusy(`${count}`);
    setGenResult(null);
    setBanner(null);
    try {
      const payload: Record<string, unknown> = {
        count,
        forceNotificationFailure: forceNotifFailure,
      };
      if (genService) payload.serviceCode = genService;
      const res = await apiFetch<GenerateResult>("/api/test/generate-leads", {
        method: "POST",
        token,
        body: JSON.stringify(payload),
      });
      setGenResult(res);
      void loadStatus(token);
    } catch (err) {
      setBanner({ tone: "err", text: err instanceof Error ? err.message : "Generation failed" });
    } finally {
      setGenBusy(null);
    }
  }

  async function runCreatePending() {
    setPayBusy("subscribe");
    setPayResult(null);
    setBanner(null);
    try {
      const res = await apiFetch<{ payment: { id: string; providerCode: string; status: string }; message: string }>(
        "/api/subscribe",
        {
          method: "POST",
          body: JSON.stringify({ providerCode: payProvider, amountCents: 4900 }),
        },
      );
      setPayResult({
        mode: "Create pending payment",
        paymentId: res.payment.id,
        providerCode: res.payment.providerCode,
        result: { status: 201, body: res as unknown as Record<string, unknown> },
        passed: res.payment.status === "PENDING",
        note: "Pending payment created via POST /api/subscribe. Quota remains unchanged until a signed webhook confirms payment.",
      });
      void loadStatus(token);
    } catch (err) {
      setBanner({ tone: "err", text: err instanceof Error ? err.message : "Failed to create pending payment" });
    } finally {
      setPayBusy(null);
    }
  }

  async function runPayment(mode: "success" | "failed" | "duplicate" | "invalid-signature") {
    setPayBusy(mode);
    setPayResult(null);
    setBanner(null);
    try {
      const res = await apiFetch<PaymentResult>("/api/test/payments", {
        method: "POST",
        token,
        body: JSON.stringify({ mode, providerCode: payProvider }),
      });
      setPayResult(res);
      void loadStatus(token);
    } catch (err) {
      setBanner({ tone: "err", text: err instanceof Error ? err.message : "Payment simulation failed" });
    } finally {
      setPayBusy(null);
    }
  }

  async function runRetry(type: "notifications" | "allocations" | "all", id?: string) {
    const key = id ? `${type}:${id}` : type;
    setRetryBusy(key);
    setRetryResult(null);
    setBanner(null);
    try {
      const res = await apiFetch<Record<string, unknown>>("/api/test/retry", {
        method: "POST",
        token,
        body: JSON.stringify(id ? { type, id } : { type }),
      });
      setRetryResult(res);
      setBanner({ tone: "ok", text: `Retry executed for ${type}.` });
      void loadStatus(token);
    } catch (err) {
      setBanner({ tone: "err", text: err instanceof Error ? err.message : "Retry failed" });
    } finally {
      setRetryBusy(null);
    }
  }

  async function toggleProvider(providerCode: string, isActive: boolean) {
    setToggleBusyCode(providerCode);
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string }>("/api/test/toggle", {
        method: "POST",
        token,
        body: JSON.stringify({ providerCode, isActive }),
      });
      setBanner({ tone: "ok", text: res.message });
      void loadStatus(token);
    } catch (err) {
      setBanner({ tone: "err", text: err instanceof Error ? err.message : "Toggle failed" });
    } finally {
      setToggleBusyCode(null);
    }
  }

  if (!unlocked) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-20">
        <Panel
          title="Protected Test Workbench"
          description="Requires x-test-token matching server TEST_TOOLS_TOKEN"
          icon={<IconLock className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-slate-600">
              Regular visitors cannot generate test leads, simulate payment webhooks, deactivate providers, or reset monthly quotas.
            </p>
            <div>
              <label htmlFor="testToken" className="block text-xs font-semibold text-slate-700">
                Access Token
              </label>
              <input
                id="testToken"
                type="password"
                className={`${inputClass} mt-1.5 font-mono`}
                placeholder="Enter TEST_TOOLS_TOKEN"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && unlock()}
              />
            </div>

            {tokenError ? (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-red-600">
                <IconAlert className="h-3.5 w-3.5 shrink-0" />
                {tokenError}
              </p>
            ) : null}

            <Button className="w-full" busy={unlocking} onClick={unlock}>
              <IconLock className="h-3.5 w-3.5" />
              Unlock Workbench
            </Button>

            {IS_LOCAL_API ? (
              <p className="text-center text-[11px] text-slate-500">
                Local default: <code className="font-mono text-slate-800">dev_test_tools_token_change_me</code>
              </p>
            ) : (
              <p className="text-center text-[11px] text-slate-500">
                Configured via <code className="font-mono text-slate-800">TEST_TOOLS_TOKEN</code> on the server.
              </p>
            )}
          </div>
        </Panel>
      </div>
    );
  }

  const totalAssignedFromBatch = genResult
    ? Object.values(genResult.byProvider).reduce((sum, n) => sum + n, 0)
    : 0;
  const exactThreeInvariant = genResult ? totalAssignedFromBatch === genResult.created * 3 : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Test Workbench
            </h1>
            <Badge tone="green" dot>
              Authenticated
            </Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Verify concurrency, HMAC webhooks, persistent rotation, and retry recovery without Postman.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" busy={statusBusy} onClick={() => void loadStatus(token)}>
            <IconRefresh className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button variant="ghost" onClick={lock}>
            Lock
          </Button>
        </div>
      </div>

      {/* Metrics */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MetricCard
          label="Enquiries"
          value={status?.counts.enquiries ?? "—"}
          sub="Unique (mobile, service)"
        />
        <MetricCard
          label="Assignments"
          value={status?.counts.assignments ?? "—"}
          sub="3 per allocated lead"
          tone="indigo"
        />
        <MetricCard
          label="Pending Queue"
          value={status?.pendingAllocations.length ?? "—"}
          sub="Awaiting capacity"
          tone={(status?.pendingAllocations.length ?? 0) > 0 ? "amber" : "neutral"}
        />
        <MetricCard
          label="Failed Emails"
          value={status?.failedNotifications.length ?? "—"}
          sub="Safe to retry"
          tone={(status?.failedNotifications.length ?? 0) > 0 ? "red" : "neutral"}
        />
      </div>

      {banner ? (
        <div
          className={`mt-4 flex items-center gap-2 rounded-md border px-3.5 py-2.5 text-xs font-medium ${
            banner.tone === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {banner.tone === "ok" ? <IconCheck className="h-4 w-4 shrink-0" /> : <IconAlert className="h-4 w-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      ) : null}

      <div className="mt-6 space-y-5">
        {/* 1. Concurrent Leads */}
        <Panel
          title="1. Concurrent Lead Generation"
          description="Last quarter of every batch repeats an earlier (mobile, service) pair to test DB duplicate prevention."
          icon={<IconBolt className="h-3.5 w-3.5" />}
          actions={
            <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={forceNotifFailure}
                onChange={(e) => setForceNotifFailure(e.target.checked)}
                className="h-3.5 w-3.5 accent-red-600"
              />
              Simulate email failure
            </label>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              value={genService}
              onChange={(e) => setGenService(e.target.value)}
              aria-label="Service type for test leads"
            >
              <option value="">All services (mixed)</option>
              <option value="SERVICE_1">Service 1 only</option>
              <option value="SERVICE_2">Service 2 only</option>
              <option value="SERVICE_3">Service 3 only</option>
            </select>
            <Button busy={genBusy === "1"} onClick={() => void runGenerate(1)}>
              Generate 1
            </Button>
            <Button variant="secondary" busy={genBusy === "10"} onClick={() => void runGenerate(10)}>
              10 Simultaneously
            </Button>
            <Button variant="secondary" busy={genBusy === "20"} onClick={() => void runGenerate(20)}>
              20 Simultaneously
            </Button>
          </div>

          {genResult ? (
            <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="green">Created: {genResult.created}</Badge>
                <Badge tone={genResult.duplicates > 0 ? "blue" : "neutral"}>
                  Duplicates blocked: {genResult.duplicates}
                </Badge>
                <Badge tone={genResult.pendingAllocation > 0 ? "amber" : "neutral"}>
                  Pending: {genResult.pendingAllocation}
                </Badge>
                <Badge tone={genResult.errors > 0 ? "red" : "neutral"}>
                  Errors: {genResult.errors}
                </Badge>
                <Badge tone={genResult.notificationsFailed > 0 ? "red" : "neutral"}>
                  Emails failed: {genResult.notificationsFailed}
                </Badge>
                <Badge mono>{genResult.durationMs}ms</Badge>
              </div>

              <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-3">
                <Badge tone={genResult.errors === 0 ? "green" : "red"} dot>
                  {genResult.errors === 0 ? "Zero runtime errors" : "Runtime errors detected"}
                </Badge>
                <Badge tone={exactThreeInvariant ? "green" : "red"} dot>
                  {exactThreeInvariant
                    ? `3x invariant OK (${totalAssignedFromBatch} = ${genResult.created} × 3)`
                    : "Assignment mismatch"}
                </Badge>
              </div>

              {Object.keys(genResult.byProvider).length > 0 ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="mr-1 font-semibold text-slate-500">Split:</span>
                  {Object.entries(genResult.byProvider)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([k, v]) => (
                      <span
                        key={k}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800"
                      >
                        {k.replace("PROVIDER_", "P")}×{v}
                      </span>
                    ))}
                </div>
              ) : null}

              {genResult.pendingReasons.length > 0 ? (
                <ul className="mt-3 space-y-1 text-xs text-orange-800">
                  {[...new Set(genResult.pendingReasons)].map((r) => (
                    <li key={r} className="rounded border border-orange-200 bg-orange-50 px-3 py-1.5">
                      {r}
                    </li>
                  ))}
                </ul>
              ) : null}

              {genResult.failures.length > 0 ? (
                <ul className="mt-3 space-y-1 font-mono text-[11px] text-red-700">
                  {genResult.failures.map((f) => (
                    <li key={f.index}>
                      #{f.index}: {f.error}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Panel>

        {/* 2. Webhooks */}
        <Panel
          title="2. Subscription & HMAC Webhook Simulator"
          description="Create pending payments and deliver signed success, failure, duplicate, or invalid-signature callbacks."
          icon={<IconCard className="h-3.5 w-3.5" />}
        >
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              value={payProvider}
              onChange={(e) => setPayProvider(e.target.value)}
              aria-label="Provider for payment simulation"
            >
              {(status?.providers ?? []).map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} ({p.remaining}/{p.monthlyQuota} left)
                </option>
              ))}
              {!status ? <option value="PROVIDER_1">Provider 1</option> : null}
            </select>

            <Button variant="secondary" busy={payBusy === "subscribe"} onClick={() => void runCreatePending()}>
              Create Pending
            </Button>
            <Button busy={payBusy === "success"} onClick={() => void runPayment("success")}>
              Success Webhook
            </Button>
            <Button variant="secondary" busy={payBusy === "failed"} onClick={() => void runPayment("failed")}>
              Failed Webhook
            </Button>
            <Button variant="secondary" busy={payBusy === "duplicate"} onClick={() => void runPayment("duplicate")}>
              Duplicate Event
            </Button>
            <Button variant="danger" busy={payBusy === "invalid-signature"} onClick={() => void runPayment("invalid-signature")}>
              Invalid Signature
            </Button>
          </div>

          {payResult ? (
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{payResult.mode}</Badge>
                {payResult.providerCode ? <Badge tone="blue">{payResult.providerCode}</Badge> : null}
                {payResult.paymentId ? <Badge mono>{payResult.paymentId.slice(-8)}</Badge> : null}
                {payResult.passed !== undefined ? (
                  <Badge tone={payResult.passed ? "green" : "red"} dot>
                    {payResult.passed ? "Passed" : "Failed"}
                  </Badge>
                ) : null}
              </div>
              {payResult.note ? <p className="mt-2 text-xs text-slate-600">{payResult.note}</p> : null}
              <JsonConsole
                title="webhook-result.json"
                data={
                  payResult.result ?? {
                    firstDelivery: payResult.firstDelivery,
                    secondDelivery: payResult.secondDelivery,
                  }
                }
              />
            </div>
          ) : null}
        </Panel>

        {/* 3 & 4: Cursors + Quotas */}
        <div className="grid gap-5 lg:grid-cols-12">
          <Panel
            className="lg:col-span-4"
            title="3. Rotation Cursors"
            description="Persisted in PostgreSQL"
          >
            <div className="space-y-2.5">
              {(status?.rotationCursors ?? []).length === 0 ? (
                <p className="text-xs text-slate-500">No cursors loaded.</p>
              ) : (
                status!.rotationCursors!.map((c) => {
                  const meta = POOL_META[c.poolKey];
                  return (
                    <div
                      key={c.poolKey}
                      className="rounded-md border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-slate-900">
                            {meta ? meta.label : c.poolKey}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500">{c.poolKey}</p>
                        </div>
                        <span className="tabular rounded bg-blue-700 px-2 py-0.5 font-mono text-xs font-bold text-white">
                          {c.cursor}
                        </span>
                      </div>
                      {meta ? (
                        <p className="mt-1.5 text-[11px] text-slate-500">
                          Pool: {meta.pool} · take {meta.take}
                        </p>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </Panel>

          <Panel
            className="lg:col-span-8"
            title="4. Provider Quotas & Toggles"
            description="Deactivate a mandatory provider (e.g. P1) to see enquiries safely queued"
            bodyClassName="p-0"
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[580px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2.5">Provider</th>
                    <th className="px-3 py-2.5">Services</th>
                    <th className="px-3 py-2.5">Used</th>
                    <th className="px-3 py-2.5">Left</th>
                    <th className="px-3 py-2.5">Total</th>
                    <th className="px-3 py-2.5">State</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(status?.providers ?? []).map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-bold text-slate-900">{p.name}</td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {p.services.map((s) => s.name.replace("Service ", "S")).join(", ")}
                      </td>
                      <td className="tabular px-3 py-2.5 font-mono text-slate-700">
                        {p.used}/{p.monthlyQuota}
                      </td>
                      <td
                        className={`tabular px-3 py-2.5 font-mono font-bold ${
                          p.remaining === 0 ? "text-red-600" : "text-blue-700"
                        }`}
                      >
                        {p.remaining}
                      </td>
                      <td className="tabular px-3 py-2.5 font-mono text-slate-600">
                        {p.totalAssigned}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone={p.isActive ? "green" : "red"} dot>
                          {p.isActive ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          size="sm"
                          variant={p.isActive ? "secondary" : "primary"}
                          busy={toggleBusyCode === p.code}
                          onClick={() => void toggleProvider(p.code, !p.isActive)}
                        >
                          {p.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        {/* 5. Recovery Queue */}
        <Panel
          title="5. Recovery Queue"
          description="Retries update existing records in place without creating duplicate assignments"
          icon={<IconRefresh className="h-3.5 w-3.5" />}
          actions={
            <>
              <Button size="sm" busy={retryBusy === "all"} onClick={() => void runRetry("all")}>
                Retry All
              </Button>
              <Button
                size="sm"
                variant="secondary"
                busy={retryBusy === "allocations"}
                onClick={() => void runRetry("allocations")}
              >
                Retry Allocations
              </Button>
              <Button
                size="sm"
                variant="secondary"
                busy={retryBusy === "notifications"}
                onClick={() => void runRetry("notifications")}
              >
                Retry Emails
              </Button>
            </>
          }
        >
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Pending Allocations ({status?.pendingAllocations.length ?? 0})
              </h3>
              <ul className="mt-2.5 space-y-2">
                {(status?.pendingAllocations ?? []).length === 0 ? (
                  <li className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                    Queue clear — every enquiry is allocated.
                  </li>
                ) : (
                  status!.pendingAllocations.map((e) => (
                    <li
                      key={e.id}
                      className="rounded-md border border-orange-200 bg-orange-50 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-orange-950">
                            {e.customerName} ·{" "}
                            <span className="font-mono font-normal">{e.mobileNumber}</span>
                          </p>
                          <p className="mt-0.5 text-[11px] text-orange-800">
                            {e.serviceCode.replace("SERVICE_", "Service ")} · {e.city}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          busy={retryBusy === `allocations:${e.id}`}
                          onClick={() => void runRetry("allocations", e.id)}
                        >
                          Retry
                        </Button>
                      </div>
                      <p className="mt-2 leading-relaxed text-orange-900">{e.reason}</p>
                    </li>
                  ))
                )}
              </ul>
            </div>

            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Failed Emails ({status?.failedNotifications.length ?? 0})
              </h3>
              <ul className="mt-2.5 space-y-2">
                {(status?.failedNotifications ?? []).length === 0 ? (
                  <li className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                    All email notifications succeeded.
                  </li>
                ) : (
                  status!.failedNotifications.map((n) => (
                    <li
                      key={n.id}
                      className="rounded-md border border-red-200 bg-red-50 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-red-950">
                            {n.providerName} — {n.customerName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-red-800">
                            {n.serviceCode.replace("SERVICE_", "Service ")} · Attempt {n.attempts}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          busy={retryBusy === `notifications:${n.id}`}
                          onClick={() => void runRetry("notifications", n.id)}
                        >
                          Retry
                        </Button>
                      </div>
                      <p className="mt-2 text-red-900">{n.error}</p>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>

          {retryResult ? <JsonConsole title="retry-result.json" data={retryResult} /> : null}
        </Panel>

        {/* 6. Ledger */}
        <Panel
          title="6. Payment & Webhook Ledger"
          description="Audit history of payments and every webhook delivery, including rejected signatures"
        >
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Payments
              </h3>
              <div className="mt-2 overflow-hidden rounded-md border border-slate-200">
                {(status?.payments ?? []).length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-500">No payments yet.</p>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="px-3 py-2">Payment</th>
                        <th className="px-2 py-2">Provider</th>
                        <th className="px-2 py-2">Amount</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {status!.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                            {p.id.slice(-8)}
                          </td>
                          <td className="px-2 py-2 font-semibold text-slate-800">
                            {p.providerCode.replace("PROVIDER_", "P")}
                          </td>
                          <td className="tabular px-2 py-2 font-mono text-slate-700">
                            ${(p.amountCents / 100).toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Badge
                              tone={
                                p.status === "SUCCEEDED"
                                  ? "green"
                                  : p.status === "FAILED"
                                    ? "red"
                                    : "amber"
                              }
                            >
                              {p.status.charAt(0) + p.status.slice(1).toLowerCase()}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Webhook Events
              </h3>
              <div className="mt-2 overflow-x-auto rounded-md border border-slate-200">
                {(status?.webhookEvents ?? []).length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-500">No events yet.</p>
                ) : (
                  <table className="w-full min-w-[420px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="px-3 py-2">Event</th>
                        <th className="px-2 py-2">ID</th>
                        <th className="px-2 py-2">Sig</th>
                        <th className="px-3 py-2 text-right">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {status!.webhookEvents.map((e) => (
                        <tr key={e.id}>
                          <td className="px-3 py-2 font-medium text-slate-800">{e.type}</td>
                          <td className="max-w-[110px] truncate px-2 py-2 font-mono text-[11px] text-slate-500">
                            {(e.eventId ?? e.claimedEventId ?? "—").slice(0, 14)}
                          </td>
                          <td className="px-2 py-2">
                            <Badge tone={e.signatureValid ? "blue" : "red"}>
                              {e.signatureValid ? "Valid" : "Invalid"}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Badge
                              tone={
                                e.outcome === "PROCESSED"
                                  ? "green"
                                  : e.outcome === "REJECTED_SIGNATURE"
                                    ? "red"
                                    : e.outcome === "DUPLICATE" || e.outcome === "ALREADY_SETTLED"
                                      ? "amber"
                                      : "neutral"
                              }
                            >
                              {e.outcome.toLowerCase().replaceAll("_", " ")}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
