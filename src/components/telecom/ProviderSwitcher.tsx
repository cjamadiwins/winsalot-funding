"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { TELECOM_PROVIDERS, parseProviderFilter, type TelecomProviderFilter } from "@/lib/telecom/config";

// One-click switch between Bell and Rogers campaigns (or both) while staying
// on the same telecom section. State lives in the URL (?provider=) so it is
// shareable, needs no storage and costs no extra request on its own.
export default function ProviderSwitcher() {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = parseProviderFilter(params.get("provider"));
  const options: { key: TelecomProviderFilter; label: string; accent: string }[] = [
    { key: "all", label: "Both", accent: "#334155" },
    { key: "bell", label: "Bell", accent: TELECOM_PROVIDERS.bell.accent },
    { key: "rogers", label: "Rogers", accent: TELECOM_PROVIDERS.rogers.accent },
    { key: "telus", label: "TELUS Internet", accent: TELECOM_PROVIDERS.telus.accent },
    { key: "telusmobility", label: "TELUS Mobility", accent: TELECOM_PROVIDERS.telusmobility.accent },
  ];
  return (
    <div role="group" aria-label="Provider campaign" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
      {options.map((o) => {
        const active = o.key === current;
        const href = o.key === "all" ? pathname : `${pathname}?provider=${o.key}`;
        return (
          <Link
            key={o.key}
            href={href}
            prefetch={false}
            aria-pressed={active}
            className={`rounded-md px-3 py-1.5 text-[13px] font-semibold transition ${active ? "text-white" : "text-slate-600 hover:bg-slate-50"}`}
            style={active ? { backgroundColor: o.accent } : undefined}
          >
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}
