"use client";

import type { ReactNode } from "react";

export type BadgeTone =
  | "neutral"
  | "green"
  | "red"
  | "amber"
  | "blue"
  | "violet"
  | "indigo"
  | "cyan";

export function Badge({
  children,
  tone = "neutral",
  mono = false,
  dot = false,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  mono?: boolean;
  dot?: boolean;
}) {
  const tones: Record<BadgeTone, string> = {
    neutral: "bg-slate-100 text-slate-700 border-slate-200",
    green: "bg-emerald-50 text-emerald-700 border-emerald-200",
    red: "bg-red-50 text-red-700 border-red-200",
    amber: "bg-orange-50 text-orange-700 border-orange-200",
    blue: "bg-blue-50 text-blue-700 border-blue-200",
    cyan: "bg-sky-50 text-sky-700 border-sky-200",
    violet: "bg-indigo-50 text-indigo-700 border-indigo-200",
    indigo: "bg-blue-50 text-blue-800 border-blue-200",
  };
  const dotColors: Record<BadgeTone, string> = {
    neutral: "bg-slate-400",
    green: "bg-emerald-500",
    red: "bg-red-500",
    amber: "bg-orange-500",
    blue: "bg-blue-600",
    cyan: "bg-sky-500",
    violet: "bg-indigo-500",
    indigo: "bg-blue-700",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold tracking-tight whitespace-nowrap ${mono ? "font-mono" : ""} ${tones[tone]}`}
    >
      {dot ? <span className={`h-1.5 w-1.5 rounded-full ${dotColors[tone]}`} /> : null}
      {children}
    </span>
  );
}

export function ServiceBadge({ code, name }: { code: string; name?: string }) {
  const tone: BadgeTone =
    code === "SERVICE_1" ? "blue" : code === "SERVICE_2" ? "cyan" : "violet";
  const label = name ?? code.replace("SERVICE_", "Service ");
  return <Badge tone={tone}>{label}</Badge>;
}

export function Panel({
  title,
  description,
  children,
  actions,
  className = "",
  bodyClassName = "px-5 py-4",
  icon,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  icon?: ReactNode;
}) {
  return (
    <section
      className={`overflow-hidden rounded-lg border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ? (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-white text-blue-700">
              {icon}
            </span>
          ) : null}
          <div className="min-w-0">
            <h2 className="font-[family-name:var(--font-display)] text-sm font-bold tracking-tight text-slate-900">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-xs text-slate-500">{description}</p>
            ) : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Button({
  children,
  onClick,
  variant = "primary",
  size = "md",
  disabled,
  busy,
  type = "button",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost" | "success";
  size?: "sm" | "md";
  disabled?: boolean;
  busy?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  const variants: Record<string, string> = {
    primary:
      "bg-blue-700 text-white hover:bg-blue-800 shadow-[0_1px_2px_rgba(29,78,216,0.2)] disabled:bg-slate-300 disabled:text-slate-500",
    secondary:
      "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:text-slate-400 disabled:bg-slate-50",
    danger:
      "bg-red-600 text-white hover:bg-red-700 disabled:opacity-50",
    success:
      "bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500",
    ghost:
      "text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:text-slate-400",
  };
  const sizes: Record<string, string> = {
    sm: "h-8 px-2.5 text-xs rounded-md",
    md: "h-9 px-4 text-[13px] rounded-md",
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed ${sizes[size]} ${variants[variant]} ${className}`}
    >
      {busy ? (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : null}
      {children}
    </button>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  children,
  hint,
  optional,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-700">
          {label}
        </label>
        {optional ? <span className="text-[11px] text-slate-400">Optional</span> : null}
      </div>
      <div className="mt-1.5">{children}</div>
      {hint && !error ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
      {error ? <p className="mt-1 text-[11px] font-semibold text-red-600">{error}</p> : null}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  sub,
  tone = "neutral",
  icon,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: "neutral" | "green" | "amber" | "red" | "indigo";
  icon?: ReactNode;
}) {
  const bar: Record<string, string> = {
    neutral: "border-l-slate-300",
    green: "border-l-emerald-500",
    amber: "border-l-orange-500",
    red: "border-l-red-500",
    indigo: "border-l-blue-600",
  };
  const accent: Record<string, string> = {
    neutral: "text-slate-900",
    green: "text-emerald-700",
    amber: "text-orange-700",
    red: "text-red-700",
    indigo: "text-blue-700",
  };
  return (
    <div
      className={`rounded-lg border border-slate-200 border-l-[3px] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${bar[tone]}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          {label}
        </span>
        {icon ? <span className="text-slate-400">{icon}</span> : null}
      </div>
      <div className={`tabular font-[family-name:var(--font-display)] mt-1.5 text-2xl font-bold tracking-tight ${accent[tone]}`}>
        {value}
      </div>
      {sub ? <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p> : null}
    </div>
  );
}

export const inputClass =
  "block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15";

export const selectClass =
  "block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15";
