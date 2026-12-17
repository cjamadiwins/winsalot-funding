import { TELECOM_AVAILABILITY_URLS, TELECOM_PROVIDERS, type TelecomProviderKey } from "@/lib/telecom/config";

// INTERNAL ONLY. Shown to Admins and agents on the authenticated Telecom
// campaign dashboards and quote pages so availability can be verified on the
// provider's official site before a quote is sent. Never part of a customer
// quote, email, PDF or order summary.
// Bell is blue and Rogers is red; the link opens the official site in a new tab.
const LABELS: Record<TelecomProviderKey, string> = {
  bell: "Bell – Check Service Availability",
  rogers: "Rogers – Check Service Availability",
};

export function ServiceAvailabilityButton({ provider }: { provider: TelecomProviderKey }) {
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

export default function ServiceAvailabilityChecker({ provider }: { provider: TelecomProviderKey }) {
  const p = TELECOM_PROVIDERS[provider];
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
