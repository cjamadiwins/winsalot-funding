import ProviderLogo from "@/components/telecom/ProviderLogo";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { formatCents } from "@/lib/telecom/catalogue";
import { TELECOM_PROVIDERS, type TelecomProviderKey } from "@/lib/telecom/config";
import Notice from "@/components/telecom/Notice";
import { buildProviderReport, type MonthSummary } from "@/lib/telecom/partner-commission";
import { mapCommissionConfig, mapCommissionPayments, mapCommissionSales } from "@/lib/telecom/store";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomAdmin } from "@/lib/telecom-auth";
import { cancelCommissionSaleAction, recordPartnerPaymentAction, saveCommissionSettingsAction } from "../actions";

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

const input = "rounded-md border px-2 py-1 text-xs";
const smallBtn = "rounded-md border px-2 py-1 text-xs font-medium";

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireTelecomAdmin();
  const sp = await searchParams;
  const currentMonth = new Date().toISOString().slice(0, 7);
  const providers: TelecomProviderKey[] = ["bell", "rogers", "telus"];
  // Session client: the commission tables' policies admit admins only.
  const db = await createSupabaseServerClient();
  const [{ data: cfgRows }, { data: saleRows }, { data: payRows }] = await Promise.all([
    db.from("telecom_commission_settings").select("*"),
    db.from("telecom_commission_sales").select("*").order("created_at", { ascending: false }).limit(5000),
    db.from("telecom_commission_payments").select("*").order("received_on", { ascending: false }).limit(5000),
  ]);
  const configs = new Map((cfgRows ?? []).map((r) => [r.provider as string, mapCommissionConfig(r)]));
  const sales = mapCommissionSales(saleRows ?? []);
  const payments = mapCommissionPayments(payRows ?? []);
  return (
    <>
      <PageHeader title="Commission Dashboard" subtitle="Admin only · Winsalot Corp. partner commission" />
      <Notice ok={sp.ok} error={sp.error} />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        Corporate partner commissions, kept separate from employee payroll and agent incentives, and never shown to agents or clients. Sales are added automatically when an admin records a confirmed sale on a referral.
      </p>
      <div className="space-y-8">
        {providers.map((p) => {
          const report = buildProviderReport({ provider: p, config: configs.get(p) ?? null, sales: sales.filter((x) => x.provider === p), payments: payments.filter((x) => x.provider === p), currentMonth });
          const accent = TELECOM_PROVIDERS[p].accent;
          return (
            <section key={p} className="rounded-xl border bg-white" style={{ borderColor: accent }}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName />
              </div>
              {!report.configured ? (
                <p className="p-4 text-sm text-slate-700">{report.reason} Bell&apos;s structure is not applied to other providers; an admin must enter this provider&apos;s confirmed structure first.</p>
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
              <div className="grid gap-5 border-t p-4 text-xs lg:grid-cols-3">
                <form action={recordPartnerPaymentAction} className="space-y-2">
                  <h3 className="text-sm font-semibold">Record a payment received</h3>
                  <input type="hidden" name="provider" value={p} />
                  <div className="flex flex-wrap gap-2">
                    <input name="amount" required inputMode="decimal" placeholder="Amount (CAD, negative = chargeback)" className={`${input} w-56`} />
                    <input name="forMonth" required placeholder="For month YYYY-MM" className={`${input} w-36`} />
                    <input type="date" name="receivedOn" required className={input} />
                    <input name="statementRef" placeholder="Statement ref" className={input} />
                    <input name="note" placeholder="Note" className={input} />
                  </div>
                  <button className={smallBtn}>Record payment</button>
                </form>
                <form action={saveCommissionSettingsAction} className="space-y-2 lg:col-span-2">
                  <h3 className="text-sm font-semibold">{configs.get(p) ? "Edit structure" : `Set the confirmed ${TELECOM_PROVIDERS[p].name} structure`}</h3>
                  <input type="hidden" name="provider" value={p} />
                  <div className="flex flex-wrap items-start gap-2">
                    <input name="base" required inputMode="decimal" defaultValue={configs.get(p) ? (configs.get(p)!.baseCents / 100).toFixed(2) : ""} placeholder="Base per sale (CAD)" className={`${input} w-40`} />
                    <select name="method" defaultValue={configs.get(p)?.method ?? "retroactive"} className={input}><option value="retroactive">Retroactive tier</option><option value="marginal">Marginal tier</option></select>
                    <textarea name="tiers" required rows={3} defaultValue={(configs.get(p)?.tiers ?? []).map((t) => `${t.minSales} ${t.multiplierBp / 100}`).join("\n")} placeholder={"One tier per line: starting sales, percent\n1 100\n11 150"} className={`${input} w-56`} />
                    <label className="flex items-center gap-1"><input type="checkbox" name="confirmed" defaultChecked={configs.get(p)?.confirmedByPartner ?? false} /> Confirmed by partner</label>
                  </div>
                  <button className={smallBtn}>Save structure</button>
                </form>
                {sales.filter((x) => x.provider === p && x.status === "confirmed").slice(0, 10).map((x) => (
                  <form key={x.id} action={cancelCommissionSaleAction} className="flex flex-wrap items-center gap-2 lg:col-span-3">
                    <input type="hidden" name="id" value={x.id} />
                    <span className="tabular-nums">Sale confirmed {x.confirmedOn}</span>
                    <input type="date" name="date" required className={input} />
                    <input name="adjustment" inputMode="decimal" placeholder="Adjustment (CAD)" className={`${input} w-32`} />
                    <input name="note" placeholder="Reason" className={input} />
                    <button className={smallBtn}>Cancel sale</button>
                  </form>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
