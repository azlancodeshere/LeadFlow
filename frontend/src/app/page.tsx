import Link from "next/link";
import { IconArrowRight, IconGrid, IconSend, IconShield, IconTerminal } from "@/components/icons";

const WORKSPACES = [
  {
    href: "/request-service",
    tag: "INTAKE",
    title: "Customer Enquiry Form",
    description:
      "Validate details, prevent duplicate (mobile, service) submissions at DB level, and distribute immediately to 3 providers.",
    icon: IconSend,
    cta: "Submit enquiry",
  },
  {
    href: "/dashboard",
    tag: "LIVE OPS",
    title: "Provider Board",
    description:
      "Track all 8 providers in real time over SSE with quotas, search, service filtering, and pagination.",
    icon: IconGrid,
    cta: "Open live board",
  },
  {
    href: "/test-tools",
    tag: "PROTECTED",
    title: "Test Workbench",
    description:
      "Fire 10 or 20 concurrent leads, verify HMAC-SHA256 webhooks, inspect rotation cursors, and retry failed emails.",
    icon: IconTerminal,
    cta: "Open workbench",
  },
];

const PROVIDERS = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"] as const;

type Role = "mandatory" | "rotating" | "none";

const ROUTING_MATRIX: {
  service: string;
  tag: string;
  rule: string;
  roles: Record<(typeof PROVIDERS)[number], Role>;
}[] = [
  {
    service: "Service 1",
    tag: "S1",
    rule: "P1 mandatory + 2 rotating from P2, P3, P4",
    roles: {
      P1: "mandatory",
      P2: "rotating",
      P3: "rotating",
      P4: "rotating",
      P5: "none",
      P6: "none",
      P7: "none",
      P8: "none",
    },
  },
  {
    service: "Service 2",
    tag: "S2",
    rule: "P5 mandatory + 2 rotating from P6, P7, P8",
    roles: {
      P1: "none",
      P2: "none",
      P3: "none",
      P4: "none",
      P5: "mandatory",
      P6: "rotating",
      P7: "rotating",
      P8: "rotating",
    },
  },
  {
    service: "Service 3",
    tag: "S3",
    rule: "P1 & P4 mandatory + 1 rotating from rest",
    roles: {
      P1: "mandatory",
      P2: "rotating",
      P3: "rotating",
      P4: "mandatory",
      P5: "rotating",
      P6: "rotating",
      P7: "rotating",
      P8: "rotating",
    },
  },
];

export default function Home() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 sm:py-10">
      {/* Asymmetric Split Hero */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="flex flex-col justify-center rounded-lg border border-slate-200/90 bg-white p-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-9 lg:col-span-7">
          <div className="inline-flex w-fit items-center gap-2 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-blue-700">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
            Automated Lead Distribution
          </div>

          <h1 className="font-[family-name:var(--font-display)] mt-4 text-3xl font-bold leading-[1.12] tracking-tight text-slate-900 sm:text-4xl">
            Route every enquiry to three eligible providers — with zero duplicates.
          </h1>

          <p className="mt-3.5 text-sm leading-relaxed text-slate-600">
            Prowider handles intake validation, PostgreSQL unique constraints, sorted
            row-level locks, persistent fair rotation, HMAC-signed payment webhooks, and
            live Server-Sent Events dashboards.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/request-service"
              className="inline-flex h-10 items-center gap-2 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.25)] transition hover:bg-blue-800"
            >
              <IconSend className="h-4 w-4" />
              Request a Service
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              Open Provider Board
              <IconArrowRight className="h-4 w-4 text-slate-400" />
            </Link>
          </div>
        </div>

        {/* Contrast Navy Architecture Card */}
        <div className="flex flex-col justify-between rounded-lg bg-slate-900 p-6 text-white shadow-sm lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-blue-400">
                System Spec
              </span>
              <IconShield className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-5 grid grid-cols-3 gap-3">
              <div className="rounded-md bg-slate-800/80 p-3">
                <p className="font-[family-name:var(--font-display)] text-2xl font-bold text-white">
                  3
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">Services</p>
              </div>
              <div className="rounded-md bg-slate-800/80 p-3">
                <p className="font-[family-name:var(--font-display)] text-2xl font-bold text-white">
                  8
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">Providers</p>
              </div>
              <div className="rounded-md bg-slate-800/80 p-3">
                <p className="font-[family-name:var(--font-display)] text-2xl font-bold text-blue-400">
                  10
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">Quota / mo</p>
              </div>
            </div>
          </div>

          <ul className="mt-5 space-y-2.5 border-t border-slate-800 pt-4 text-xs text-slate-300">
            <li className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Duplicate rule</span>
              <span className="font-mono text-[11px] text-white">UNIQUE(mobile, service)</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Concurrency</span>
              <span className="font-mono text-[11px] text-white">SELECT … FOR UPDATE</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Webhook auth</span>
              <span className="font-mono text-[11px] text-emerald-400">HMAC-SHA256</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Live updates</span>
              <span className="font-mono text-[11px] text-blue-400">SSE /api/events/leads</span>
            </li>
          </ul>
        </div>
      </section>

      {/* Workspace Launch Strip */}
      <section className="mt-6 grid gap-4 md:grid-cols-3">
        {WORKSPACES.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group flex flex-col justify-between rounded-lg border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-blue-400 hover:shadow-[0_6px_18px_-10px_rgba(29,78,216,0.25)]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-100 text-slate-700 transition group-hover:bg-blue-700 group-hover:text-white">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold tracking-wider text-slate-500">
                    {item.tag}
                  </span>
                </div>
                <h2 className="font-[family-name:var(--font-display)] mt-4 text-base font-bold text-slate-900">
                  {item.title}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {item.description}
                </p>
              </div>
              <div className="mt-5 flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                <span>{item.cta}</span>
                <IconArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          );
        })}
      </section>

      {/* Allocation Matrix */}
      <section className="mt-6 overflow-hidden rounded-lg border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-sm font-bold text-slate-900">
              Allocation Routing Matrix
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              All-or-nothing rule: if a mandatory provider is inactive or full, the lead is marked pending allocation.
            </p>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-blue-700" />
              Mandatory
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm border border-blue-300 bg-blue-50" />
              Rotating
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">Service</th>
                {PROVIDERS.map((p) => (
                  <th key={p} className="px-2 py-3 text-center">
                    {p}
                  </th>
                ))}
                <th className="px-5 py-3">Rule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ROUTING_MATRIX.map((row) => (
                <tr key={row.service} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-7 items-center justify-center rounded bg-slate-900 font-mono text-[10px] font-bold text-white">
                        {row.tag}
                      </span>
                      <span className="text-xs font-semibold text-slate-900">
                        {row.service}
                      </span>
                    </div>
                  </td>
                  {PROVIDERS.map((p) => {
                    const role = row.roles[p];
                    return (
                      <td key={p} className="px-2 py-3 text-center">
                        {role === "mandatory" ? (
                          <span className="inline-flex h-6 w-10 items-center justify-center rounded bg-blue-700 text-[10px] font-bold uppercase text-white">
                            REQ
                          </span>
                        ) : role === "rotating" ? (
                          <span className="inline-flex h-6 w-10 items-center justify-center rounded border border-blue-200 bg-blue-50 text-[10px] font-bold uppercase text-blue-700">
                            ROT
                          </span>
                        ) : (
                          <span className="text-slate-300">·</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-5 py-3 text-xs text-slate-600">{row.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
