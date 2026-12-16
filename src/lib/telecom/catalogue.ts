// Business Telecom catalogue model + MOCK seed data.
//
// Everything here is a data shape or sample data. The real catalogue is
// admin-editable and lives in the database (Phase 3, awaiting approval);
// this module is what the app reads through, so swapping the mock source for
// the database changes nothing downstream. Money is integer CENTS (CAD).
//
// Rule: a commercial condition that has not been confirmed is carried as
// `confirmed: false` and is NEVER applied by the quote engine (it is shown
// as a warning instead).

export type ProviderKey = "bell" | "rogers";
export type ProductKind = "internet" | "mobility" | "landline";
export type ProvinceCode = "ON" | "AB" | "BC";

export type CatalogueItem = {
  id: string;
  provider: ProviderKey;
  kind: ProductKind;
  name: string;
  monthlyCents: number;
  provinces: ProvinceCode[];
  provincesConfirmed: boolean;
  // Contract term. null = not known.
  termMonths: number | null;
  termConfirmed: boolean;
  // One-off sign-up credit (e.g. "$350 in month 2").
  signupCreditCents: number | null;
  creditMonth: number | null;
  creditConfirmed: boolean;
  installFeeCents: number | null;
  // ISO date (yyyy-mm-dd); the item is not offered after this date.
  promoExpires: string | null;
  active: boolean;
  // Internet only
  speedMbps?: number;
  area?: "fttb" | "non_fttb";
  // Mobility only: null dataGb = unlimited
  dataGb?: number | null;
  coverage?: string;
  notes?: string;
};

export type BundleRule = {
  id: string;
  label: string;
  provider: ProviderKey;
  // Needs at least one line of this product kind from the same provider...
  requiresKind: ProductKind;
  // ...to discount each selected line of this kind.
  appliesToKind: ProductKind;
  discountCents: number;
  // null = every plan of requiresKind qualifies (flagged for confirmation).
  eligiblePlanIds: string[] | null;
  confirmed: boolean;
  note?: string;
};

export type TaxComponent = { name: string; rateBps: number }; // 1300 = 13.00%
export type TaxRate = { province: ProvinceCode; components: TaxComponent[]; confirmed: boolean };

export type CatalogueSettings = {
  // Whether the supplied price sheet is before or after tax is UNCONFIRMED.
  priceTaxTreatment: "exclusive" | "inclusive";
  priceTaxTreatmentConfirmed: boolean;
};

export type Catalogue = {
  items: CatalogueItem[];
  bundleRules: BundleRule[];
  taxRates: TaxRate[];
  settings: CatalogueSettings;
};

const ALL: ProvinceCode[] = ["ON", "AB", "BC"];

function bellOntarioInternet(speedMbps: number, dollars: number, extra: Partial<CatalogueItem> = {}): CatalogueItem {
  const label = speedMbps >= 1000 ? `${speedMbps / 1000} Gbps` : `${speedMbps} Mbps`;
  return {
    id: `bell-on-${speedMbps}`,
    provider: "bell",
    kind: "internet",
    name: `Bell Business Internet ${label}`,
    monthlyCents: Math.round(dollars * 100),
    provinces: ["ON"],
    provincesConfirmed: true,
    // Supplied pricing sheet: three-year term and $350 credit in month 2
    // for packages up to 3 Gbps.
    termMonths: 36,
    termConfirmed: true,
    signupCreditCents: 35000,
    creditMonth: 2,
    creditConfirmed: true,
    installFeeCents: null,
    promoExpires: null,
    active: true,
    speedMbps,
    ...extra,
  };
}

// MOCK seed built from the supplied pricing sheet. For local development and
// tests only - the real source of truth is the admin-edited database.
export const MOCK_CATALOGUE: Catalogue = {
  items: [
    ...[5, 10, 15, 25].map((s) => bellOntarioInternet(s, 49.95)),
    bellOntarioInternet(50, 59.95),
    bellOntarioInternet(100, 64.95),
    bellOntarioInternet(1000, 69.95),
    bellOntarioInternet(1500, 74.95),
    bellOntarioInternet(3000, 89.95),
    // 8 Gbps: contract and credit conditions require confirmation.
    bellOntarioInternet(8000, 185.0, {
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      notes: "Contract and credit conditions to be confirmed.",
    }),
    {
      id: "bell-abbc-1500",
      provider: "bell",
      kind: "internet",
      name: "Bell Business Internet 1.5 Gbps",
      monthlyCents: 7500,
      provinces: ["AB", "BC"],
      provincesConfirmed: true,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      speedMbps: 1500,
      notes: "Contract terms and sign-up credits to be confirmed.",
    },
    {
      id: "bell-landline",
      provider: "bell",
      kind: "landline",
      name: "Bell Business Landline",
      monthlyCents: 2871,
      provinces: ALL,
      provincesConfirmed: false,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      notes: "Provincial availability and terms to be confirmed.",
    },
    {
      id: "rogers-1500-fttb",
      provider: "rogers",
      kind: "internet",
      name: "Rogers Business Internet 1.5 Gbps (Bell FTTB area)",
      monthlyCents: 8000,
      provinces: ["ON"],
      provincesConfirmed: false,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      speedMbps: 1500,
      area: "fttb",
      notes: "Provincial availability, term and credits to be confirmed.",
    },
    {
      id: "rogers-1500-nonfttb",
      provider: "rogers",
      kind: "internet",
      name: "Rogers Business Internet 1.5 Gbps (Bell non-FTTB area)",
      monthlyCents: 9000,
      provinces: ["ON"],
      provincesConfirmed: false,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      speedMbps: 1500,
      area: "non_fttb",
      notes: "Provincial availability, term and credits to be confirmed.",
    },
    {
      id: "rogers-mobile-40",
      provider: "rogers",
      kind: "mobility",
      name: "Rogers Mobility 160 GB (Canada-USA)",
      monthlyCents: 4000,
      provinces: ALL,
      provincesConfirmed: false,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      dataGb: 160,
      coverage: "Canada-USA",
    },
    {
      id: "rogers-mobile-55",
      provider: "rogers",
      kind: "mobility",
      name: "Rogers Mobility Unlimited (Canada-USA-Mexico)",
      monthlyCents: 5500,
      provinces: ALL,
      provincesConfirmed: false,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      dataGb: null,
      coverage: "Canada-USA-Mexico, unlimited calling to 27 countries",
    },
    {
      id: "rogers-mobile-65",
      provider: "rogers",
      kind: "mobility",
      name: "Rogers Mobility Global Unlimited",
      monthlyCents: 6500,
      provinces: ALL,
      provincesConfirmed: false,
      termMonths: null,
      termConfirmed: false,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      dataGb: null,
      coverage: "Global plan with unlimited data",
    },
  ],
  bundleRules: [
    {
      id: "rogers-internet-mobility-10",
      label: "Rogers $10 internet discount with an eligible Rogers cellphone plan",
      provider: "rogers",
      requiresKind: "mobility",
      appliesToKind: "internet",
      discountCents: 1000,
      eligiblePlanIds: null,
      confirmed: true,
      note: "The list of eligible Rogers cellphone plans is to be confirmed.",
    },
  ],
  // Statutory rates, seeded for development ONLY and marked unconfirmed until
  // an admin verifies them.
  taxRates: [
    { province: "ON", components: [{ name: "HST", rateBps: 1300 }], confirmed: false },
    { province: "AB", components: [{ name: "GST", rateBps: 500 }], confirmed: false },
    {
      province: "BC",
      components: [
        { name: "GST", rateBps: 500 },
        { name: "PST", rateBps: 700 },
      ],
      confirmed: false,
    },
  ],
  settings: { priceTaxTreatment: "exclusive", priceTaxTreatmentConfirmed: false },
};

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-CA")}.${String(abs % 100).padStart(2, "0")}`;
}

export function itemsFor(cat: Catalogue, provider: ProviderKey, kind: ProductKind, province: ProvinceCode, asOf: string): CatalogueItem[] {
  return cat.items.filter(
    (i) => i.active && i.provider === provider && i.kind === kind && i.provinces.includes(province) && (!i.promoExpires || i.promoExpires >= asOf)
  );
}
