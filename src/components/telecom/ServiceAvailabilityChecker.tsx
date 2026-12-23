import { TELECOM_AVAILABILITY_URLS, TELECOM_PROVIDERS, TELECOM_TELUS_BUSINESS_LABEL, TELECOM_TELUS_BUSINESS_URL, TELECOM_TELUS_WIRELESS_LABEL, TELECOM_TELUS_WIRELESS_URL, TELECOM_TELUS_FIBRE_LABEL, TELECOM_TELUS_FIBRE_NOTE, TELECOM_TELUS_FIBRE_URL, type TelecomProviderKey } from "@/lib/telecom/config";

// INTERNAL ONLY. Shown to Admins and agents on the authenticated Telecom
// campaign dashboards and quote pages so availability can be verified on the
// provider's official site before a quote is sent. Never part of a customer
// quote, email, PDF or order summary.
// Bell is blue and Rogers is red; the link opens the official site in a new tab.
const LABELS: Record<"bell" | "rogers", string> = {
  bell: "Bell – Check Service Availability",
  rogers: "Rogers – Check Service Availability",
};

export function ServiceAvailabilityButton({ provider }: { provider: "bell" | "rogers" }) {
  return (
    <a
      href={TELECOM_AVAILABILITY_URLS[provider]}
      target="_blank"
      rel="noopener noreferrer"
      data-service-availability-button={provider}
      className="inline-flex items-center rounded-md px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-offset-2"
      style={{ backgroundColor: provider === "bell" ? "#0057B8" : "#DA291C" }}
    >
      {LABELS[provider]}
      <span className="sr-only"> (opens the official {TELECOM_PROVIDERS[provider].name} website in a new tab)</span>
    </a>
  );
}

// Bell quoting in Alberta / British Columbia only: preliminary TELUS fibre check
// (internal verification; not shown to customers).
export function TelusFibreAvailabilityButton() {
  return (
    <div data-telus-fibre-checker>
      <a
        href={TELECOM_TELUS_FIBRE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center rounded-md px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-offset-2"
        style={{ backgroundColor: "#0057B8" }}
      >
        {TELECOM_TELUS_FIBRE_LABEL}
        <span className="sr-only"> (opens the TELUS website in a new tab)</span>
      </a>
      <p className="mt-1 text-xs text-slate-600">{TELECOM_TELUS_FIBRE_NOTE}</p>
    </div>
  );
}

// TELUS: two internal availability checks (business and wireless home internet).
export function TelusAvailabilityButtons() {
  const link = (href: string, label: string, key: string) => (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-telus-availability={key}
      className="inline-flex items-center rounded-md px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-offset-2"
      style={{ backgroundColor: "#4B286D" }}
    >
      {label}
      <span className="sr-only"> (opens the TELUS website in a new tab)</span>
    </a>
  );
  return (
    <div className="flex flex-wrap gap-2" data-telus-availability-buttons>
      {link(TELECOM_TELUS_BUSINESS_URL, TELECOM_TELUS_BUSINESS_LABEL, "business")}
      {link(TELECOM_TELUS_WIRELESS_URL, TELECOM_TELUS_WIRELESS_LABEL, "wireless")}
    </div>
  );
}

export default function ServiceAvailabilityChecker({ provider }: { provider: TelecomProviderKey }) {
  const p = TELECOM_PROVIDERS[provider];
  if (provider === "telusmobility") {
    return (
      <section className="mb-6 rounded-xl border bg-white p-4" style={{ borderLeft: `4px solid ${p.accent}` }} data-service-availability="telusmobility">
        <h2 className="text-sm font-semibold text-slate-800">Service Availability</h2>
        <p className="mt-1 text-xs text-slate-600">Internal use only. TELUS Business Mobility is quoted nationwide, subject to service availability. Confirm coverage at the customer&apos;s location with TELUS before sending a quote. Not shown on customer quotes or emails.</p>
      </section>
    );
  }
  if (provider === "telus") {
    return (
      <section className="mb-6 rounded-xl border bg-white p-4" style={{ borderLeft: `4px solid ${p.accent}` }} data-service-availability="telus">
        <h2 className="text-sm font-semibold text-slate-800">Service Availability Checker</h2>
        <p className="mt-1 text-xs text-slate-600">Internal use only. Verify the customer&apos;s address on the official TELUS pages before sending a quote. Not shown on customer quotes or emails.</p>
        <div className="mt-3"><TelusAvailabilityButtons /></div>
      </section>
    );
  }
  return (
    <section className="mb-6 rounded-xl border bg-white p-4" style={{ borderLeft: `4px solid ${p.accent}` }} data-service-availability={provider}>
      <h2 className="text-sm font-semibold text-slate-800">Service Availability Checker</h2>
      <p className="mt-1 text-xs text-slate-600">
        Internal use only. Verify the customer&apos;s address on the official {p.name} Internet page before sending a quote. Not shown on customer quotes or emails.
      </p>
      <div className="mt-3"><ServiceAvailabilityButton provider={provider} /></div>
    </section>
  );
}
