// Business Telecom commissions (pure). NO rates live in code: every rule is
// admin-supplied data (telecom_commission_rules). With no matching rule the
// expected commission is null (unknown), never a guess.
import type { ProductKind, ProviderKey } from "./catalogue";

export type CommissionBasis = "flat_cents" | "percent_of_monthly_bp"; // bp = basis points (100 = 1%)

export type CommissionTier = {
  minUnits: number; // inclusive, units sold by the agent in the period
  amount: number; // cents for flat_cents; basis points for percent
};

export type CommissionRule = {
  id: string;
  provider: ProviderKey;
  kind: ProductKind | "any";
  basis: CommissionBasis;
  tiers: CommissionTier[]; // ascending minUnits; first typically 1 or 0
  agentShareBp: number | null; // agent incentive share of commission; null = not configured
  confirmed: boolean;
};

export type CommissionStatus = "expected" | "earned" | "received" | "charged_back";

export type CommissionLine = {
  provider: ProviderKey;
  kind: ProductKind;
  monthlyCents: number;
  unitsInPeriod: number; // including this sale
};

export function findRule(rules: CommissionRule[], provider: ProviderKey, kind: ProductKind): CommissionRule | null {
  const matches = rules.filter((r) => r.confirmed && r.provider === provider && (r.kind === kind || r.kind === "any"));
  // exact kind beats "any"
  return matches.find((r) => r.kind === kind) ?? matches[0] ?? null;
}

export function tierAmount(rule: CommissionRule, units: number): number | null {
  const sorted = [...rule.tiers].sort((a, b) => a.minUnits - b.minUnits);
  let hit: CommissionTier | null = null;
  for (const t of sorted) if (units >= t.minUnits) hit = t;
  return hit ? hit.amount : null;
}

export function expectedCommissionCents(line: CommissionLine, rules: CommissionRule[]): number | null {
  const rule = findRule(rules, line.provider, line.kind);
  if (!rule) return null;
  const amt = tierAmount(rule, line.unitsInPeriod);
  if (amt == null) return null;
  return rule.basis === "flat_cents" ? Math.round(amt) : Math.round((line.monthlyCents * amt) / 10000);
}

export function agentIncentiveCents(commissionCents: number | null, rule: CommissionRule | null): number | null {
  if (commissionCents == null || !rule || rule.agentShareBp == null) return null;
  return Math.round((commissionCents * rule.agentShareBp) / 10000);
}

export type CommissionEntry = {
  provider: ProviderKey;
  status: CommissionStatus;
  cents: number;
};

export type CommissionTotals = Record<CommissionStatus, number>;

const zero = (): CommissionTotals => ({ expected: 0, earned: 0, received: 0, charged_back: 0 });

// Per-provider separate reporting; chargebacks reduce the net received figure.
export function summarizeCommissions(entries: CommissionEntry[]): {
  byProvider: Record<ProviderKey, CommissionTotals & { netReceived: number }>;
  all: CommissionTotals & { netReceived: number };
} {
  const mk = () => ({ ...zero(), netReceived: 0 });
  const out = { byProvider: { bell: mk(), rogers: mk(), telus: mk(), telusmobility: mk() }, all: mk() };
  for (const e of entries) {
    for (const bucket of [out.byProvider[e.provider], out.all]) bucket[e.status] += e.cents;
  }
  for (const b of [out.byProvider.bell, out.byProvider.rogers, out.byProvider.telus, out.all]) b.netReceived = b.received - b.charged_back;
  return out;
}

const NEXT: Record<CommissionStatus, CommissionStatus[]> = {
  expected: ["earned"],
  earned: ["received"],
  received: ["charged_back"],
  charged_back: [],
};
export function canCommissionTransition(from: CommissionStatus, to: CommissionStatus): boolean {
  return NEXT[from].includes(to);
}
