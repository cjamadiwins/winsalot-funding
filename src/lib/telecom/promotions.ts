// Provider promotions (pure). A promotion is INFORMATIONAL on a quote: it
// never changes the monthly totals, taxes or savings. The Rogers CA$600
// promotion is a one-time BILL CREDIT that Rogers applies to the customer's
// Rogers bill once eligibility is confirmed - it is not cash back and not a
// monthly discount, and the wording below never says otherwise.
//
// Eligibility, plans, provinces and dates are admin-editable (database table
// `telecom_promotions`); the defaults here are used only until that table is
// available. Nothing here applies to Bell.
import type { ProviderKey, ProvinceCode } from "./catalogue";

export type Promotion = {
  id: string;
  provider: ProviderKey;
  name: string;
  kind: "bill_credit";
  amountCents: number;
  provinces: ProvinceCode[]; // empty = every province
  planIds: string[]; // empty = every internet plan of the provider
  startsOn: string | null; // yyyy-mm-dd
  expiresOn: string | null; // yyyy-mm-dd (inclusive)
  eligibility: string;
  eligibilityConfirmed: boolean;
  active: boolean;
};

export const ROGERS_600_PROMOTION_ID = "rogers-600-bill-credit";

export const DEFAULT_PROMOTIONS: Promotion[] = [
  {
    id: ROGERS_600_PROMOTION_ID,
    provider: "rogers",
    name: "Rogers CA$600 bill credit",
    kind: "bill_credit",
    amountCents: 60000,
    provinces: ["ON"],
    planIds: [],
    startsOn: null,
    expiresOn: null,
    eligibility: "Eligibility, applicable plans and the date the credit appears on the bill are set by Rogers and must be confirmed by Rogers before the customer is told they qualify.",
    eligibilityConfirmed: false,
    active: true,
  },
];

export type PromotionNotice = {
  id: string;
  provider: ProviderKey;
  name: string;
  amount: string; // e.g. CA$600.00
  headline: string;
  detail: string;
  confirmed: boolean;
};

function cad(cents: number): string {
  return `CA$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function validatePromotion(p: Promotion): string[] {
  const errs: string[] = [];
  if (!p.name.trim()) errs.push("A promotion name is required.");
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0 || p.amountCents > 1_000_000) errs.push("Enter a credit amount greater than zero.");
  if (p.startsOn && !/^\d{4}-\d{2}-\d{2}$/.test(p.startsOn)) errs.push("Start date must be a valid date.");
  if (p.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(p.expiresOn)) errs.push("Expiry date must be a valid date.");
  if (p.startsOn && p.expiresOn && p.expiresOn < p.startsOn) errs.push("The expiry date cannot be before the start date.");
  if (!p.eligibility.trim()) errs.push("Eligibility conditions are required.");
  return errs;
}

// Promotions that may be shown for this provider / province / chosen plan on
// this date. A plan-specific promotion needs a chosen plan; Bell never matches
// a Rogers promotion because provider must be equal.
export function applicablePromotions(
  all: Promotion[],
  args: { provider: ProviderKey; province: ProvinceCode; internetId?: string | null; asOf: string },
): Promotion[] {
  return all.filter((p) => {
    if (!p.active || p.provider !== args.provider) return false;
    if (p.provinces.length && !p.provinces.includes(args.province)) return false;
    if (p.startsOn && args.asOf < p.startsOn) return false;
    if (p.expiresOn && args.asOf > p.expiresOn) return false;
    if (p.planIds.length && (!args.internetId || !p.planIds.includes(args.internetId))) return false;
    return true;
  });
}

export function promotionNotice(p: Promotion): PromotionNotice {
  const amount = cad(p.amountCents);
  const expiry = p.expiresOn ? ` Offer ends ${p.expiresOn}.` : "";
  return {
    id: p.id,
    provider: p.provider,
    name: p.name,
    amount,
    headline: `${amount} bill credit from Rogers`,
    detail: p.eligibilityConfirmed
      ? `One-time ${amount} credit applied by Rogers to your Rogers bill once eligibility is confirmed. It is a bill credit - not cash back and not a monthly discount - and does not reduce the monthly prices shown.${expiry} ${p.eligibility}`.trim()
      : `Rogers may offer a one-time ${amount} bill credit, applied to your Rogers bill only if Rogers confirms you are eligible. It is not cash back and not a monthly discount, and does not reduce the monthly prices shown. Eligibility is not yet confirmed for this quotation.${expiry}`,
    confirmed: p.eligibilityConfirmed,
  };
}

// Row <-> model mapping for the database table.
export function mapPromotionRow(r: Record<string, unknown>): Promotion {
  const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    id: String(r.id), provider: r.provider as ProviderKey, name: String(r.name), kind: "bill_credit",
    amountCents: Number(r.amount_cents), provinces: arr(r.provinces) as ProvinceCode[], planIds: arr(r.plan_ids),
    startsOn: typeof r.starts_on === "string" ? r.starts_on : null, expiresOn: typeof r.expires_on === "string" ? r.expires_on : null,
    eligibility: String(r.eligibility ?? ""), eligibilityConfirmed: r.eligibility_confirmed === true, active: r.active === true,
  };
}
