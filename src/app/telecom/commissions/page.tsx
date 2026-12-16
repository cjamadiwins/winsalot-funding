import ProviderLogo from "@/components/telecom/ProviderLogo";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { formatCents } from "@/lib/telecom/catalogue";
import { TELECOM_PROVIDERS, type TelecomProviderKey } from "@/lib/telecom/config";
import { MOCK_PARTNER_PAYMENTS, MOCK_PARTNER_SALES } from "@/lib/telecom/mock-data";
import { PARTNER_COMMISSION_DEFAULTS, buildProviderReport, type MonthSummary } from "@/lib/telecom/partner-commission";
import { requireTelecomAdmin } from "@/lib/telecom-auth";

// ADMIN ONLY. requireTelecomAdmin() 404s every agent and client before any
// data is read; database policies on the commission tables repeat the rule.
// Winsalot's corporate partner commission - not payroll, not agent incentives.
const RECON: Record<MonthSummary["reconciliation"], string> = { reconciled: "Reconciled", underpaid: "Underpaid", overpaid: "Overpaid", no_activity: "No activity" };

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export default async function Page() {
  await requireTelecomAdmin();
  const currentMonth = "2026-12"; // sample data month; live data uses the current month
  const providers: TelecomProviderKey[] = ["bell", "rogers"];
  return (
    <>
      <PageHeader title="Commission Dashboard" subtitle="Admin only · Winsalot Corp. partner commission · sample data" />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        Sample figures for layout review. These are corporate partner commissions, kept separate from employee payroll and agent incentives, and are never shown to agents or clients.
      </p>
      <div className="space-y-8">
        {providers.map((p) => {
          const report = buildProviderReport({ provider: p, config: PARTNER_COMMISSION_DEFAULTS[p], sales: MOCK_PARTNER_SALES, payments: MOCK_PARTNER_PAYMENTS, currentMonth });
          const accent = TELECOM_PROVIDERS[p].accent;
          return (
            <section key={p} className="rounded-xl border bg-white" style={{ borderColor: accent }}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName />
              </div>
              {!report.configured ? (
                <p className="p-4 text-sm text-slate-700">{report.reason} Bell&apos;s structure is not applied to Rogers; an admin must enter Rogers&apos; confirmed structure first.</p>
              ) : (
                <div className="space-y-5 p-4">
                  {!report.config.confirmedByPartner && (
                    <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">This commission structure is pending partner confirmation. Base amount, tiers and payout method ({report.config.method === "retroactive" ? "all sales at the reached tier" : "each sale at its own tier"}) are admin-configurable.</p>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Stat label="Confirmed sales this month" value={String(report.current.confirmedSales)} sub={`${report.current.pendingSales} pending`} />
                    <Stat label="Current tier" value={report.current.tierNumber ? `Tier ${report.current.tierNumber}` : "None yet"} sub={report.current.salesToNextTier != null ? `${report.current.salesToNextTier} more sale${report.current.salesToNextTier === 1 ? "" : "s"} to next tier` : "Top tier reached"} />
                    <Stat label="Commission per sale" value={formatCents(report.current.perSaleCents)} sub={`Base ${formatCents(report.config.baseCents)}`} />
                    <Stat label="Estimated total" value={formatCents(report.current.estimatedCents)} sub="If pending sales confirm" />
                    <Stat label="Confirmed commission earned" value={formatCents(report.current.earnedCents)} />
                    <Stat label="Commission received" value={formatCents(report.current.receivedCents)} />
                    <Stat label="Outstanding receivable" value={formatCents(report.current.outstandingCents)} sub={report.current.overpaidCents ? `Overpaid by ${formatCents(report.current.overpaidCents)}` : undefined} />
                    <Stat label="Reconciliation" value={RECON[report.current.reconciliation]} />
                  </div>
                  <div className="grid gap-5 lg:grid-cols-2">
                    <div>
                      <h2 className="mb-2 text-sm font-semibold">Monthly history and reconciliation</h2>
                      <table className="w-full text-left text-xs">
                        <thead className="uppercase text-slate-500"><tr><th className="py-1">Month</th><th>Sales</th><th className="text-right">Earned</th><th className="text-right">Received</th><th className="text-right">Outstanding</th><th>Status</th></tr></thead>
                        <tbody>
                          {report.months.map((m) => (
                            <tr key={m.month} className="border-t">
                              <td className="py-1">{m.month}</td><td className="tabular-nums">{m.confirmedSales}</td>
                              <td className="text-right tabular-nums">{formatCents(m.earnedCents)}</td><td className="text-right tabular-nums">{formatCents(m.receivedCents)}</td>
                              <td className="text-right tabular-nums">{formatCents(m.outstandingCents)}</td><td>{RECON[m.reconciliation]}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div>
                      <h2 className="mb-2 text-sm font-semibold">Yearly history</h2>
                      <table className="w-full text-left text-xs">
                        <thead className="uppercase text-slate-500"><tr><th className="py-1">Year</th><th>Sales</th><th className="text-right">Earned</th><th className="text-right">Received</th><th className="text-right">Outstanding</th></tr></thead>
                        <tbody>
                          {report.years.map((y) => (
                            <tr key={y.year} className="border-t">
                              <td className="py-1">{y.year}</td><td className="tabular-nums">{y.confirmedSales}</td>
                              <td className="text-right tabular-nums">{formatCents(y.earnedCents)}</td><td className="text-right tabular-nums">{formatCents(y.receivedCents)}</td>
                              <td className="text-right tabular-nums">{formatCents(y.outstandingCents)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <h2 className="mb-1 mt-4 text-sm font-semibold">Tiers</h2>
                      <ul className="text-xs text-slate-700">
                        {report.config.tiers.map((t, i) => (
                          <li key={t.minSales}>Tier {i + 1}: from {t.minSales} sale{t.minSales === 1 ? "" : "s"} - {t.multiplierBp / 100}% ({formatCents(Math.round((report.config.baseCents * t.multiplierBp) / 10000))} per sale)</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
