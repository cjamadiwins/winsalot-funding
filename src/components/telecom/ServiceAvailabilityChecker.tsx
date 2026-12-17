import { TELECOM_AVAILABILITY_URLS, TELECOM_PROVIDERS, type TelecomProviderKey } from "@/lib/telecom/config";

// Internal-only helper for agents and admins: opens the provider's official
// business-internet availability page in a new tab so the customer's address
// can be checked before quoting. Rendered only on the authenticated Telecom
// campaign pages; it is never part of a customer quote, email, PDF or order.
export default function ServiceAvailabilityChecker({ provider }: { provider: TelecomProviderKey }) {
  const p = TELECOM_PROVIDERS[provider];
  return (
    <section className="mb-6 rounded-xl border bg-white p-4" style={{ borderLeft: `4px solid ${p.accent}` }} data-service-availability={provider}>
      <h2 className="text-sm font-semibold text-slate-800">Service Availability Checker</h2>
      <p className="mt-1 text-xs text-slate-600">
        Internal use only. Check the customer&apos;s address on the official {p.name} Internet page before quoting. Not shown on customer quotes or emails.
      </p>
      <a
        href={TELECOM_AVAILABILITY_URLS[provider]}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-block rounded-md px-3 py-1.5 text-sm font-medium text-white"
        style={{ backgroundColor: p.accent }}
      >
        Check {p.name} Internet availability
      </a>
    </section>
  );
}
