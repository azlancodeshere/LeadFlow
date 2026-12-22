"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch, ApiError, type EnquiryResponse } from "@/lib/api";
import { Badge, Button, Field, inputClass, Panel, selectClass, ServiceBadge } from "@/components/ui";
import { IconAlert, IconArrowRight, IconCheck, IconCopy, IconSend } from "@/components/icons";

interface FormState {
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceCode: string;
  description: string;
}

const INITIAL: FormState = {
  customerName: "",
  mobileNumber: "",
  city: "",
  serviceCode: "",
  description: "",
};

const SERVICES = [
  {
    code: "SERVICE_1",
    label: "Service 1",
    mandatory: ["P1"],
    rotating: ["P2", "P3", "P4"],
    take: 2,
    summary: "Provider 1 always receives the lead, plus two rotating from Providers 2, 3, and 4.",
  },
  {
    code: "SERVICE_2",
    label: "Service 2",
    mandatory: ["P5"],
    rotating: ["P6", "P7", "P8"],
    take: 2,
    summary: "Provider 5 always receives the lead, plus two rotating from Providers 6, 7, and 8.",
  },
  {
    code: "SERVICE_3",
    label: "Service 3",
    mandatory: ["P1", "P4"],
    rotating: ["P2", "P3", "P5", "P6", "P7", "P8"],
    take: 1,
    summary: "Providers 1 and 4 always receive the lead, plus one rotating from the remaining six.",
  },
] as const;

type Errors = Partial<Record<keyof FormState, string>>;

function normalizeMobile(value: string): string {
  let s = value.replace(/[\s\-().]/g, "");
  if (s.startsWith("+91")) s = s.slice(3);
  else if (s.length === 12 && s.startsWith("91")) s = s.slice(2);
  return s;
}

function validate(form: FormState): Errors {
  const errors: Errors = {};
  if (form.customerName.trim().length < 2) {
    errors.customerName = "Enter customer name (minimum 2 characters).";
  }
  const normalizedPhone = normalizeMobile(form.mobileNumber);
  if (!/^\d{10}$/.test(normalizedPhone)) {
    errors.mobileNumber = "Enter a valid 10-digit mobile number.";
  }
  if (form.city.trim().length < 2) {
    errors.city = "Enter a valid city name.";
  }
  if (!form.serviceCode) {
    errors.serviceCode = "Select a service type.";
  }
  if (form.description.trim().length < 10) {
    errors.description = "Describe your requirement in at least 10 characters.";
  }
  return errors;
}

const STEPS = [
  "Validate input and normalize the 10-digit mobile number",
  "Reject duplicate (mobile, service) at database level",
  "Lock eligible providers in sorted order and rotate fairly",
  "Persist 3 assignments inside one atomic transaction",
  "Send email notifications and push live SSE updates",
];

export default function RequestServicePage() {
  const [form, setForm] = useState<FormState>(INITIAL);
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<EnquiryResponse | null>(null);
  const [failure, setFailure] = useState<{ title: string; message: string; isDuplicate?: boolean } | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const selectedService = SERVICES.find((s) => s.code === form.serviceCode) ?? null;

  function set<K extends keyof FormState>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);
    setFailure(null);

    const clientErrors = validate(form);
    setErrors(clientErrors);
    if (Object.keys(clientErrors).length > 0) return;

    setSubmitting(true);
    try {
      const payload = {
        customerName: form.customerName.trim(),
        mobileNumber: normalizeMobile(form.mobileNumber),
        city: form.city.trim(),
        serviceCode: form.serviceCode,
        description: form.description.trim(),
      };
      const res = await apiFetch<EnquiryResponse>("/api/enquiries", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setResult(res);
      setForm(INITIAL);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFailure({
          title: "Duplicate enquiry blocked (409 Conflict)",
          message:
            "This mobile number already submitted an enquiry for the selected service. You can still submit enquiries for other services.",
          isDuplicate: true,
        });
      } else if (err instanceof ApiError && err.status === 400) {
        const issues = err.data.issues as { path: string; message: string }[] | undefined;
        if (issues) {
          const mapped: Errors = {};
          for (const issue of issues) {
            if (issue.path in INITIAL) (mapped as Record<string, string>)[issue.path] = issue.message;
          }
          setErrors(mapped);
        } else {
          setFailure({ title: "Validation error", message: "Check the highlighted fields and try again." });
        }
      } else {
        setFailure({
          title: "Submission failed",
          message: err instanceof Error ? err.message : "Something went wrong. Please try again.",
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  function copyRefId(id: string) {
    void navigator.clipboard.writeText(id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Request a Service
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Submit your enquiry once — no provider selection required. It routes automatically to three eligible providers.
          </p>
        </div>
        <Link
          href="/dashboard"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          Open Provider Board
          <IconArrowRight className="h-3.5 w-3.5 text-slate-400" />
        </Link>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Form */}
        <div className="space-y-5 lg:col-span-7">
          <Panel
            title="Customer Enquiry Form"
            description="POST /api/enquiries — validated on client and server"
            icon={<IconSend className="h-3.5 w-3.5" />}
          >
            <form onSubmit={onSubmit} className="space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Customer Name" htmlFor="customerName" error={errors.customerName}>
                  <input
                    id="customerName"
                    className={inputClass}
                    value={form.customerName}
                    onChange={(e) => set("customerName", e.target.value)}
                    placeholder="Aarav Mehta"
                    autoComplete="name"
                  />
                </Field>
                <Field
                  label="Mobile Number"
                  htmlFor="mobileNumber"
                  error={errors.mobileNumber}
                  hint="10 digits (+91 and spaces auto-normalized)"
                >
                  <input
                    id="mobileNumber"
                    className={`${inputClass} font-mono tabular`}
                    value={form.mobileNumber}
                    onChange={(e) => set("mobileNumber", e.target.value)}
                    placeholder="9876543210"
                    inputMode="tel"
                    autoComplete="tel"
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="City" htmlFor="city" error={errors.city}>
                  <input
                    id="city"
                    className={inputClass}
                    value={form.city}
                    onChange={(e) => set("city", e.target.value)}
                    placeholder="Bengaluru"
                  />
                </Field>
                <Field label="Service Type" htmlFor="serviceCode" error={errors.serviceCode}>
                  <select
                    id="serviceCode"
                    className={selectClass}
                    value={form.serviceCode}
                    onChange={(e) => set("serviceCode", e.target.value)}
                  >
                    <option value="">Select a service…</option>
                    {SERVICES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <Field
                label="Description of the Requirement"
                htmlFor="description"
                error={errors.description}
                hint={`${form.description.trim().length} / 2000 characters`}
              >
                <textarea
                  id="description"
                  rows={4}
                  className={inputClass}
                  value={form.description}
                  onChange={(e) => set("description", e.target.value)}
                  placeholder="Describe what you need, expected timeline, and any specific requirements…"
                />
              </Field>

              {failure ? (
                <div
                  className={`flex items-start gap-2.5 rounded-md border px-3.5 py-3 text-xs ${
                    failure.isDuplicate
                      ? "border-orange-300 bg-orange-50 text-orange-800"
                      : "border-red-300 bg-red-50 text-red-800"
                  }`}
                >
                  <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-bold">{failure.title}</p>
                    <p className="mt-0.5 leading-relaxed">{failure.message}</p>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <span className="text-[11px] text-slate-500">
                  1 enquiry allowed per mobile number &amp; service.
                </span>
                <Button type="submit" busy={submitting} disabled={submitting}>
                  <IconSend className="h-3.5 w-3.5" />
                  Submit Enquiry
                </Button>
              </div>
            </form>
          </Panel>

          {result ? (
            <Panel
              title={
                result.status === "ALLOCATED"
                  ? "Enquiry Distributed"
                  : "Saved — Pending Allocation"
              }
              description={
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                  <span>ref: {result.enquiry.id}</span>
                  <button
                    type="button"
                    onClick={() => copyRefId(result.enquiry.id)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                  >
                    {copiedId ? <IconCheck className="h-3 w-3 text-emerald-600" /> : <IconCopy className="h-3 w-3" />}
                    {copiedId ? "Copied" : "Copy"}
                  </button>
                </span>
              }
              actions={
                <Badge tone={result.status === "ALLOCATED" ? "green" : "amber"} dot>
                  {result.status === "ALLOCATED" ? "Allocated" : "Pending"}
                </Badge>
              }
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <ServiceBadge code={result.enquiry.service.code} name={result.enquiry.service.name} />
                  <Badge mono>{result.enquiry.mobileNumber}</Badge>
                  <Badge>{result.enquiry.city}</Badge>
                </div>

                {result.status === "ALLOCATED" && result.assignedProviders ? (
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    {result.assignedProviders.map((p) => {
                      const notif = result.notifications?.find((n) => n.providerCode === p.code);
                      return (
                        <div
                          key={p.id}
                          className="rounded-md border border-slate-200 bg-slate-50 p-3"
                        >
                          <p className="text-xs font-bold text-slate-900">{p.name}</p>
                          {notif ? (
                            <div className="mt-2">
                              <Badge tone={notif.ok ? "green" : "red"} dot>
                                {notif.ok
                                  ? notif.simulated
                                    ? "Email sim"
                                    : "Email sent"
                                  : "Email failed"}
                              </Badge>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {result.status === "PENDING_ALLOCATION" ? (
                  <div className="rounded-md border border-orange-300 bg-orange-50 p-3.5 text-xs text-orange-900">
                    <p className="font-bold">Reason recorded</p>
                    <p className="mt-1 leading-relaxed">
                      {result.enquiry.pendingReason ?? result.message}
                    </p>
                  </div>
                ) : null}

                <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
                  <span className="text-slate-500">Live board updates within ~2.5s.</span>
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                  >
                    View on dashboard
                    <IconArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            </Panel>
          ) : null}
        </div>

        {/* Right Side */}
        <div className="space-y-5 lg:col-span-5">
          <Panel
            title="Live Routing Preview"
            description="Updates when you select a service"
          >
            {selectedService ? (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <ServiceBadge code={selectedService.code} name={selectedService.label} />
                  <span className="text-xs font-semibold text-slate-500">3 providers / lead</span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">{selectedService.summary}</p>
                <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-slate-50">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                    <span className="font-semibold text-slate-500">Mandatory</span>
                    <div className="flex gap-1.5">
                      {selectedService.mandatory.map((p) => (
                        <span
                          key={p}
                          className="rounded bg-blue-700 px-2 py-0.5 font-mono text-[11px] font-bold text-white"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                    <span className="font-semibold text-slate-500">
                      Rotating (pick {selectedService.take})
                    </span>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {selectedService.rotating.map((p) => (
                        <span
                          key={p}
                          className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center text-xs text-slate-500">
                Select a service type to preview its mandatory and rotating providers.
              </div>
            )}
          </Panel>

          <Panel
            title="Processing Pipeline"
            description="Executed atomically inside PostgreSQL"
          >
            <ol className="space-y-3">
              {STEPS.map((text, i) => (
                <li key={text} className="flex items-start gap-3 text-xs text-slate-600">
                  <span className="flex h-5 w-6 shrink-0 items-center justify-center rounded bg-slate-900 font-mono text-[10px] font-bold text-white">
                    {i + 1}
                  </span>
                  <span className="pt-0.5 leading-relaxed">{text}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
    </div>
  );
}
