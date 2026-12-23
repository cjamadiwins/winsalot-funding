// Winsalot Corp.'s corporate partner commission (pure). ADMIN-ONLY data.
// Deliberately imports nothing from employee payroll, agent incentives or the
// per-product commission module: corporate partner income is a separate ledger.
//
// The structure (base amount, tier thresholds/multipliers and the payout
// method) is admin-supplied configuration. Bell's structure is seeded from
// Winsalot's brief but flagged UNCONFIRMED by the partner. Rogers has NO
// structure until one is separately confirmed - Bell's is never reused.
import type { ProviderKey } from "./catalogue";

export type PayoutMethod = "retroactive" | "marginal";
// retroactive: every sale in the month is paid at the rate of the tier the
//   month's confirmed-sale count reaches (11 sales -> all 11 at 150%).
// marginal: each sale is paid at the tier of its own position in the month
//   (sales 1-10 at 100%, sale 11 at 150%).

export type CommissionTier = { minSales: number; multiplierBp: number }; // 10000 = 100%

export type PartnerCommissionConfig = {
  provider: ProviderKey;
  baseCents: number;
  tiers: CommissionTier[];
  method: PayoutMethod;
  confirmedByPartner: boolean;
};

export const BELL_DEFAULT_CONFIG: PartnerCommissionConfig = {
  provider: "bell",
  baseCents: 7500,
  tiers: [
    { minSales: 1, multiplierBp: 10000 },
    { minSales: 11, multiplierBp: 15000 },
    { minSales: 21, multiplierBp: 20000 },
  ],
  method: "retroactive",
  confirmedByPartner: false,
};

// No Rogers structure exists yet.
export const PARTNER_COMMISSION_DEFAULTS: Record<ProviderKey, PartnerCommissionConfig | null> = { bell: BELL_DEFAULT_CONFIG, rogers: null, telus: null, telusmobility: null };

export function validateConfig(c: PartnerCommissionConfig): string[] {
  const errs: string[] = [];
  if (!Number.isInteger(c.baseCents) || c.baseCents <= 0) errs.push("The base commission must be a positive amount.");
  if (c.tiers.length === 0) errs.push("At least one tier is required.");
  c.tiers.forEach((t, i) => {
    if (!Number.isInteger(t.minSales) || t.minSales < 1) errs.push(`Tier ${i + 1}: the starting sale count must be 1 or more.`);
    if (!Number.isInteger(t.multiplierBp) || t.multiplierBp <= 0) errs.push(`Tier ${i + 1}: the multiplier must be greater than zero.`);
    if (i > 0 && t.minSales <= c.tiers[i - 1].minSales) errs.push(`Tier ${i + 1}: thresholds must increase.`);
  });
  if (c.tiers[0] && c.tiers[0].minSales !== 1) errs.push("The first tier must start at 1 sale.");
  return errs;
}

export function tierIndexFor(c: PartnerCommissionConfig, sales: number): number {
  let idx = -1;
  c.tiers.forEach((t, i) => { if (sales >= t.minSales) idx = i; });
  return idx;
}

export function perSaleCents(c: PartnerCommissionConfig, tierIdx: number): number {
  return tierIdx < 0 ? 0 : Math.round((c.baseCents * c.tiers[tierIdx].multiplierBp) / 10000);
}

// Total commission for `sales` confirmed sales in one month.
export function commissionForCount(c: PartnerCommissionConfig, sales: number): number {
  if (sales <= 0) return 0;
  if (c.method === "retroactive") return sales * perSaleCents(c, tierIndexFor(c, sales));
  let total = 0;
  for (let n = 1; n <= sales; n++) total += perSaleCents(c, tierIndexFor(c, n));
  return total;
}

export type PartnerSale = {
  id: string;
  provider: ProviderKey;
  status: "pending" | "confirmed" | "cancelled";
  confirmedOn: string | null; // yyyy-mm-dd; the month it counts toward
  adjustmentCents: number; // manual +/- (e.g. partner correction)
};

export type PartnerPayment = {
  id: string;
  provider: ProviderKey;
  receivedOn: string;
  forMonth: string; // yyyy-mm the payment settles
  amountCents: number; // negative for a chargeback / clawback
  statementRef: string | null;
};

const monthOf = (d: string) => d.slice(0, 7);

export type MonthSummary = {
  month: string; // yyyy-mm
  confirmedSales: number;
  pendingSales: number;
  tierNumber: number | null; // 1-based; null if no confirmed sales
  perSaleCents: number;
  estimatedCents: number; // if pending sales are also confirmed
  earnedCents: number; // confirmed sales + adjustments
  receivedCents: number;
  outstandingCents: number; // earned - received, never negative
  overpaidCents: number;
  salesToNextTier: number | null;
  reconciliation: "reconciled" | "underpaid" | "overpaid" | "no_activity";
};

export function summarizeMonth(config: PartnerCommissionConfig, sales: PartnerSale[], payments: PartnerPayment[], month: string): MonthSummary {
  const mine = sales.filter((s) => s.provider === config.provider);
  const inMonth = mine.filter((s) => s.confirmedOn && monthOf(s.confirmedOn) === month);
  const confirmed = inMonth.filter((s) => s.status === "confirmed");
  const pending = mine.filter((s) => s.status === "pending" && s.confirmedOn && monthOf(s.confirmedOn) === month);
  const adjustments = inMonth.filter((s) => s.status !== "cancelled").reduce((n, s) => n + s.adjustmentCents, 0);
  const idx = tierIndexFor(config, confirmed.length);
  const earned = commissionForCount(config, confirmed.length) + adjustments;
  const received = payments.filter((p) => p.provider === config.provider && p.forMonth === month).reduce((n, p) => n + p.amountCents, 0);
  const next = config.tiers[idx + 1];
  const outstanding = Math.max(0, earned - received);
  const overpaid = Math.max(0, received - earned);
  return {
    month,
    confirmedSales: confirmed.length,
    pendingSales: pending.length,
    tierNumber: idx < 0 ? null : idx + 1,
    perSaleCents: perSaleCents(config, idx),
    estimatedCents: commissionForCount(config, confirmed.length + pending.length) + adjustments,
    earnedCents: earned,
    receivedCents: received,
    outstandingCents: outstanding,
    overpaidCents: overpaid,
    salesToNextTier: next ? next.minSales - confirmed.length : null,
    reconciliation: earned === 0 && received === 0 ? "no_activity" : outstanding > 0 ? "underpaid" : overpaid > 0 ? "overpaid" : "reconciled",
  };
}

export type ProviderReport =
  | { provider: ProviderKey; configured: false; reason: string }
  | { provider: ProviderKey; configured: true; config: PartnerCommissionConfig; current: MonthSummary; months: MonthSummary[]; years: { year: string; confirmedSales: number; earnedCents: number; receivedCents: number; outstandingCents: number }[] };

// One provider's full report. Recalculated from the raw sales and payments on
// every call, so confirming, cancelling or adjusting a sale is reflected
// immediately and history can never drift from the ledger.
export function buildProviderReport(args: {
  provider: ProviderKey;
  config: PartnerCommissionConfig | null;
  sales: PartnerSale[];
  payments: PartnerPayment[];
  currentMonth: string;
}): ProviderReport {
  const { provider, config } = args;
  if (!config) return { provider, configured: false, reason: "No commission structure has been confirmed for this provider." };
  const errs = validateConfig(config);
  if (errs.length) return { provider, configured: false, reason: errs[0] };
  const months = new Set<string>([args.currentMonth]);
  for (const s of args.sales) if (s.provider === provider && s.confirmedOn) months.add(monthOf(s.confirmedOn));
  for (const p of args.payments) if (p.provider === provider) months.add(p.forMonth);
  const list = [...months].sort().map((m) => summarizeMonth(config, args.sales, args.payments, m));
  const byYear = new Map<string, { year: string; confirmedSales: number; earnedCents: number; receivedCents: number; outstandingCents: number }>();
  for (const m of list) {
    const y = m.month.slice(0, 4);
    const row = byYear.get(y) ?? { year: y, confirmedSales: 0, earnedCents: 0, receivedCents: 0, outstandingCents: 0 };
    row.confirmedSales += m.confirmedSales;
    row.earnedCents += m.earnedCents;
    row.receivedCents += m.receivedCents;
    row.outstandingCents += m.outstandingCents;
    byYear.set(y, row);
  }
  return {
    provider, configured: true, config,
    current: list.find((m) => m.month === args.currentMonth)!,
    months: [...list].reverse(),
    years: [...byYear.values()].sort((a, b) => b.year.localeCompare(a.year)),
  };
}
