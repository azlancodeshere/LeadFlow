"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { API_BASE } from "@/lib/api";
import { IconActivity, IconGrid, IconSend, IconTerminal } from "./icons";

const NAV_ITEMS = [
  { href: "/", label: "Overview", desc: "Routing rules & system", icon: IconActivity },
  { href: "/request-service", label: "Request Service", desc: "Customer intake form", icon: IconSend },
  { href: "/dashboard", label: "Provider Board", desc: "8 providers · live SSE", icon: IconGrid },
  { href: "/test-tools", label: "Test Workbench", desc: "Load & webhook lab", icon: IconTerminal },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/api/health`)
      .then((res) => {
        if (!cancelled) setApiOnline(res.ok);
      })
      .catch(() => {
        if (!cancelled) setApiOnline(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  const activeNav = NAV_ITEMS.find((item) =>
    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href),
  );

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Left Sidebar Rail (desktop) */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200/90 bg-white lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-200/80 px-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-700 text-white">
            <svg viewBox="0 0 18 18" className="h-4 w-4" fill="none">
              <path
                d="M3 14V4h5.5a3 3 0 0 1 0 6H3m6.5-1 5 5m0 0V9.5m0 4.5H10"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <p className="font-[family-name:var(--font-display)] text-base font-bold leading-none tracking-tight text-slate-900">
              Prowider
            </p>
            <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.12em] text-slate-400">
              Lead Router
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
          <p className="px-3 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
            Workspace
          </p>
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`group relative flex items-center gap-3 rounded-md px-3 py-2.5 transition ${
                  active
                    ? "bg-blue-50 text-blue-800"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                {active ? (
                  <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-blue-700" />
                ) : null}
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-blue-700" : "text-slate-400 group-hover:text-slate-600"
                  }`}
                />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold leading-tight">
                    {item.label}
                  </p>
                  <p
                    className={`truncate text-[11px] leading-tight mt-0.5 ${
                      active ? "text-blue-600/80" : "text-slate-400"
                    }`}
                  >
                    {item.desc}
                  </p>
                </div>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200/80 p-4">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Backend API
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                <span
                  className={`h-2 w-2 rounded-full ${
                    apiOnline === null
                      ? "bg-slate-400"
                      : apiOnline
                        ? "bg-emerald-500"
                        : "bg-red-500"
                  }`}
                />
                {apiOnline === null ? "Checking" : apiOnline ? "Online" : "Offline"}
              </span>
            </div>
            <p className="mt-1.5 truncate font-mono text-[10px] text-slate-500">
              {API_BASE.replace(/^https?:\/\//, "")}
            </p>
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            3 services · 8 providers · 10/mo quota
          </p>
        </div>
      </aside>

      {/* Mobile Top Nav */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-700 text-xs font-bold text-white">
              P
            </span>
            <span className="font-[family-name:var(--font-display)] text-sm font-bold text-slate-900">
              Prowider
            </span>
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                apiOnline ? "bg-emerald-500" : apiOnline === false ? "bg-red-500" : "bg-slate-400"
              }`}
            />
            {apiOnline ? "API Online" : apiOnline === false ? "Offline" : "..."}
          </span>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-slate-100 px-3 py-2">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-blue-700 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Desktop slim context bar */}
        <div className="hidden h-12 items-center justify-between border-b border-slate-200/80 bg-white/80 px-8 backdrop-blur lg:flex">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Prowider</span>
            <span className="text-slate-300">/</span>
            <span className="font-semibold text-slate-800">
              {activeNav?.label ?? "Page"}
            </span>
          </div>
          
        </div>

        <main className="flex-1">{children}</main>

        <footer className="border-t border-slate-200/80 bg-white px-4 py-3.5 text-xs text-slate-500 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Prowider — Automated Lead Generation &amp; Distribution</span>
            <span className="font-mono text-[11px] text-slate-400">
              next.js · express · prisma · postgresql
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
