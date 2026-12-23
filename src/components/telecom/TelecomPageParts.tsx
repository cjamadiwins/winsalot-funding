import type { ReactNode } from "react";
import ProviderLogo from "./ProviderLogo";
import { TELECOM_PROVIDERS, TELECOM_PROVINCES, type TelecomProviderFilter, type TelecomProviderKey } from "@/lib/telecom/config";

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="font-heading text-2xl font-bold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

// Branded band for a provider's own section. Bell blue / Rogers red accent
// only - the surrounding CRM chrome stays Winsalot-branded.
export function ProviderBand({ provider, subtitle }: { provider: TelecomProviderKey; subtitle: string }) {
  const p = TELECOM_PROVIDERS[provider];
  return (
    <div className="mb-6 flex items-center justify-between rounded-xl border px-5 py-4" style={{ borderColor: p.accent, backgroundColor: p.accentSoft }}>
      <div className="flex items-center gap-4">
        <ProviderLogo provider={provider} size="lg" />
        <div>
          <div className="text-lg font-bold" style={{ color: p.accent }}>{p.name}</div>
          <div className="text-sm text-slate-600">{subtitle}</div>
        </div>
      </div>
      <span className="hidden rounded-full px-3 py-1 text-xs font-semibold text-white sm:inline" style={{ backgroundColor: p.accent }}>
        {provider === "telusmobility" ? "Canada-wide" : provider === "telus" ? "AB · BC" : provider === "rogers" ? "ON · AB · BC · SK · MB" : "ON · AB · BC"}
      </span>
    </div>
  );
}

export function ComingSoon({ phase, children }: { phase: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">
      <div className="mb-2 inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">{phase}</div>
      <div>{children}</div>
    </div>
  );
}

// Shows which provider campaign(s) a page is scoped to.
export function FilterNote({ filter }: { filter: TelecomProviderFilter }) {
  if (filter === "all") return <p className="mb-4 text-xs text-slate-500">Showing Bell, Rogers and TELUS campaigns separately. Use the switcher to focus on one.</p>;
  return (
    <p className="mb-4 flex items-center gap-2 text-xs text-slate-500">
      Showing <ProviderLogo provider={filter} size="sm" /> campaign only.
    </p>
  );
}

export function ProvinceFocus() {
  return (
    <div className="flex flex-wrap gap-2">
      {TELECOM_PROVINCES.map((p) => (
        <span
          key={p.code}
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            p.status === "active" || p.status === "initial" ? "bg-emerald-100 text-emerald-800" : p.status === "planned" ? "bg-slate-100 text-slate-700" : p.status === "standby" ? "bg-blue-100 text-blue-800" : "bg-rose-50 text-rose-700 line-through"
          }`}
        >
          {p.name} {p.status === "active" ? "- active" : p.status === "initial" ? "- initial campaign" : p.status === "planned" ? "- planned" : p.status === "standby" ? "- on standby" : "- excluded"}
        </span>
      ))}
    </div>
  );
}
