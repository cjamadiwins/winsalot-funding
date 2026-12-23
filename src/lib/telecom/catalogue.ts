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

// "telusmobility" is TELUS Business Mobility (BYOD and Device Plans). It is a provider of
// its own, deliberately separate from "telus" (TELUS Internet): no shared plans, branding
// copy, notices, credits or terms.
export type ProviderKey = "bell" | "rogers" | "telus" | "telusmobility";
// "device" = a handset charged monthly on a device plan (TELUS Mobility only).
export type ProductKind = "internet" | "mobility" | "landline" | "device";
export type ProvinceCode = "ON" | "AB" | "BC" | "SK" | "MB" | "QC" | "NB" | "NL" | "NS" | "PE" | "YT" | "NT" | "NU";
// Where the service is installed. Rogers Xfinity Residential plans are quotable
// ONLY at a residential address; every business plan ONLY at a commercial one.
export type AddressType = "commercial" | "residential";

// Rogers Western Canada pricing (3- and 5-year, Internet Only or Bundled).
export const ROGERS_WEST_PROVINCES: ProvinceCode[] = ["AB", "BC", "SK", "MB"];

// A customer-facing feature line on a mobility or landline plan. `highlight`
// marks the line to call out on screen, in the PDF and in the email.
export type PlanFeature = { text: string; highlight?: boolean };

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
  // True when the plan deliberately carries NO sign-up credit (e.g. Bell
  // Alberta / British Columbia). The credit section is hidden entirely and no
  // "credit to be confirmed" note is shown.
  noSignupCredit?: boolean;
  // Provinces where this item's sign-up credit does NOT apply (the credit and
  // its banner are hidden there). E.g. the Bell Landline CA$150 credit is not
  // offered in Alberta or British Columbia.
  noCreditProvinces?: ProvinceCode[];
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
  // Mobility and landline: feature lines shown on every customer-facing surface.
  features?: PlanFeature[];
  notes?: string;
  // Customer-facing speed wording when the plan states download AND upload
  // (e.g. "50 Mbps download / 10 Mbps upload"). Falls back to speedMbps.
  speedText?: string;
  // Regular (non-promotional) monthly price, shown struck through beside the
  // promotional price. Informational only: never used in any total.
  regularMonthlyCents?: number;
  // Rogers Western Canada: "internet_only" or "bundled" (bundled pricing needs an
  // active Rogers cellphone or landline service, billed separately).
  pricingType?: "internet_only" | "bundled";
  // "residential": a consumer plan whose use for a business is NOT yet confirmed
  // by the provider. Such quotes carry a notice and may not be emailed until an
  // agent/admin confirms business eligibility and authorization.
  eligibility?: "business" | "residential";
  // Rogers Xfinity Residential (Alberta and British Columbia). `monthlyCents` is the
  // WITHOUT cross-sell price; `crossSellDiscountCents` is taken off ONLY when the agent
  // has confirmed cross-sell eligibility. `shippingFeeCents` is a separate one-time
  // charge. These plans carry no business contract term and no sign-up credit.
  line?: "xfinity";
  tvTier?: string;
  crossSellDiscountCents?: number;
  shippingFeeCents?: number;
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
  // Provinces the rule applies in (undefined = everywhere the provider quotes).
  provinces?: ProvinceCode[];
  confirmed: boolean;
  note?: string;
};

// 1300 = 13.00%. Fractional basis points are allowed (QST 9.975% = 997.5).
// Fractional basis points are allowed (QST 9.975% = 997.5).
export type TaxComponent = { name: string; rateBps: number };
// `confirmedFor`: providers for which this (otherwise unconfirmed) rate may be used on an issued quote.
export type TaxRate = { province: ProvinceCode; components: TaxComponent[]; confirmed: boolean; confirmedFor?: ProviderKey[] };
export const taxRateConfirmedFor = (rate: TaxRate | undefined, provider: ProviderKey): boolean => !!rate && (rate.confirmed || !!rate.confirmedFor?.includes(provider));

export type CatalogueSettings = {
  // Whether the supplied price sheet is before or after tax is UNCONFIRMED.
  priceTaxTreatment: "exclusive" | "inclusive";
  priceTaxTreatmentConfirmed: boolean;
  // Provinces with pricing loaded but NOT open for quoting. Only an admin
  // can move a province out of standby (see activateProvince).
  standbyProvinces: ProvinceCode[];
};

export type Catalogue = {
  items: CatalogueItem[];
  bundleRules: BundleRule[];
  taxRates: TaxRate[];
  settings: CatalogueSettings;
};

const ALL: ProvinceCode[] = ["ON", "AB", "BC"];
// Rogers Mobility plans and pricing are nationwide: the same packages apply in SK and MB.
const ROGERS_MOBILITY_PROVINCES: ProvinceCode[] = ["ON", "AB", "BC", "SK", "MB"];

// Rogers Business Internet, Western Canada (AB, BC, SK, MB). Prices are monthly,
// before tax, per the supplied price list: [Mbps, 3-yr internet only, 3-yr bundled,
// 5-yr internet only, 5-yr bundled] in dollars.
const ROGERS_WEST_PRICES: [number, number, number, number, number][] = [
  [75, 65, 65, 55, 55],
  [300, 80, 70, 70, 60],
  [750, 85, 75, 75, 65],
  [1000, 85, 75, 75, 65],
  [1500, 95, 85, 80, 70],
  [2000, 100, 90, 80, 70],
];
export const rogersWestId = (speed: number, years: 3 | 5, bundled: boolean) => `rogers-w-${speed}-${years}y-${bundled ? "bundle" : "solo"}`;
function rogersWestItems(): CatalogueItem[] {
  const out: CatalogueItem[] = [];
  for (const [speed, s3, b3, s5, b5] of ROGERS_WEST_PRICES) {
    const label = speed >= 1000 ? `${speed / 1000} Gbps` : `${speed} Mbps`;
    for (const [years, bundled, dollars] of [[3, false, s3], [3, true, b3], [5, false, s5], [5, true, b5]] as const) {
      out.push({
        id: rogersWestId(speed, years, bundled),
        provider: "rogers",
        kind: "internet",
        name: `Rogers Business Internet ${label} (${years}-year, ${bundled ? "bundled" : "internet only"})`,
        monthlyCents: dollars * 100,
        provinces: ROGERS_WEST_PROVINCES,
        provincesConfirmed: true,
        termMonths: years * 12,
        termConfirmed: true,
        // The CA$600 bill credit is a promotion (see promotions), not a catalogue credit.
        signupCreditCents: null,
        creditMonth: null,
        creditConfirmed: false,
        noSignupCredit: true,
        installFeeCents: null,
        promoExpires: null,
        active: true,
        speedMbps: speed,
        pricingType: bundled ? "bundled" : "internet_only",
        notes: "",
      });
    }
  }
  return out;
}

// Rogers Xfinity Residential (Alberta and British Columbia). Prices are monthly, before
// tax, WITHOUT cross-sell; every plan is $10 less with an eligible cross-sell. Dollars:
// [Mbps, internet only, Essentials TV, Add 10 TV, Plus TV, Ultimate TV + OTT].
export const XFINITY_PROVINCES: ProvinceCode[] = ["AB", "BC"];
export const XFINITY_CROSS_SELL_DISCOUNT_CENTS = 1000;
export const XFINITY_SHIPPING_FEE_CENTS = 2999;
export const XFINITY_TV_TIERS = [
  { key: "essentials", label: "Essentials TV" },
  { key: "add10", label: "Add 10 TV" },
  { key: "plus", label: "Plus TV" },
  { key: "ultimate", label: "Ultimate TV + OTT" },
] as const;
const XFINITY_PRICES: [number, number, number, number, number, number][] = [
  [500, 65, 105, 115, 130, 160],
  [1000, 75, 115, 125, 140, 170],
  [2000, 85, 125, 135, 150, 180],
];
export const xfinityId = (speed: number, tv: (typeof XFINITY_TV_TIERS)[number]["key"] | null) => `rogers-x-${speed}-${tv ?? "net"}`;
function xfinityItems(): CatalogueItem[] {
  const out: CatalogueItem[] = [];
  for (const [speed, net, ...tv] of XFINITY_PRICES) {
    const label = speed >= 1000 ? `${speed / 1000} Gbps` : `${speed} Mbps`;
    const plans: { tier: (typeof XFINITY_TV_TIERS)[number] | null; dollars: number }[] = [{ tier: null, dollars: net }, ...XFINITY_TV_TIERS.map((tier, i) => ({ tier, dollars: tv[i] }))];
    for (const { tier, dollars } of plans) {
      out.push({
        id: xfinityId(speed, tier?.key ?? null),
        provider: "rogers",
        kind: "internet",
        name: tier ? `Rogers Xfinity Internet ${label} + ${tier.label}` : `Rogers Xfinity Internet ${label}`,
        monthlyCents: dollars * 100,
        provinces: XFINITY_PROVINCES,
        provincesConfirmed: true,
        // Residential plan: NO business contract term, NO catalogue sign-up credit
        // (the CA$600 business bill credit is never applied to it).
        termMonths: null,
        termConfirmed: false,
        signupCreditCents: null,
        creditMonth: null,
        creditConfirmed: false,
        noSignupCredit: true,
        installFeeCents: null,
        promoExpires: null,
        active: true,
        speedMbps: speed,
        line: "xfinity",
        ...(tier ? { tvTier: tier.label } : {}),
        crossSellDiscountCents: XFINITY_CROSS_SELL_DISCOUNT_CENTS,
        shippingFeeCents: XFINITY_SHIPPING_FEE_CENTS,
        notes: "",
      });
    }
  }
  return out;
}

function bellInternet(province: "ON" | "QC", speedMbps: number, dollars: number, extra: Partial<CatalogueItem> = {}): CatalogueItem {
  const label = speedMbps >= 1000 ? `${speedMbps / 1000} Gbps` : `${speedMbps} Mbps`;
  return {
    id: `bell-${province.toLowerCase()}-${speedMbps}`,
    provider: "bell",
    kind: "internet",
    name: `Bell Business Internet ${label}`,
    monthlyCents: Math.round(dollars * 100),
    provinces: [province],
    provincesConfirmed: true,
    // Supplied pricing sheet: three-year (36-month) term and $350 credit applied to the second invoice.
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

const bellOntarioInternet = (speed: number, dollars: number, extra: Partial<CatalogueItem> = {}) => bellInternet("ON", speed, dollars, extra);
const bellQuebecInternet = (speed: number, dollars: number, extra: Partial<CatalogueItem> = {}) => bellInternet("QC", speed, dollars, extra);

function telusPlan(id: string, name: string, monthlyCents: number, regularCents: number, speedMbps: number, speedText: string, tech: "fibre" | "wireless"): CatalogueItem {
  return {
    id,
    provider: "telus",
    kind: "internet",
    name,
    monthlyCents,
    regularMonthlyCents: regularCents,
    provinces: ["AB", "BC"],
    provincesConfirmed: true,
    termMonths: null,
    termConfirmed: false,
    signupCreditCents: null,
    creditMonth: null,
    creditConfirmed: false,
    noSignupCredit: true,
    installFeeCents: null,
    promoExpires: null,
    active: true,
    speedMbps,
    speedText,
    eligibility: "residential",
    features: [
      { text: "Unlimited data for the first two years" },
      { text: "Pre-authorized payment discounts" },
    ],
    notes: `${tech === "wireless" ? "Wireless Home Internet" : "TELUS Internet"}. Residential plan: business eligibility to be confirmed.`,
  };
}

// MOCK seed built from the supplied pricing sheet. For local development and
// tests only - the real source of truth is the admin-edited database.
// TELUS Business Mobility, nationwide (every province and territory, subject to service
// availability). Prices are monthly, before tax, in CAD, per the supplied TELUS price sheet.
// There is NO contract term, bill credit, sign-up credit or installation fee: none was
// supplied, and no Bell or Rogers promotion, credit or commitment ever applies to TELUS plans.
//   BYOD         first line $40 (160 GB Canada-USA); additional lines $35 (120 GB Canada-wide)
//   Device Plan  first line $55 (160 GB Canada-USA); second line $50 (120 GB Canada-wide)
//   Devices      Apple iPhone 17 $15/month; Google Pixel 11 $0/month
// Device Plans are limited to TELUS_MOBILITY_DEVICE_MAX_LINES (2) lines: the supplied sheet has
// no price for a third or later line, and none is assumed.
export const TELUS_MOBILITY_PROVINCES: ProvinceCode[] = ["ON", "AB", "BC", "SK", "MB", "QC", "NB", "NL", "NS", "PE", "YT", "NT", "NU"];
export const TELUS_MOBILITY_MAX_LINES = 20; // BYOD
export const TELUS_MOBILITY_DEVICE_MAX_LINES = 2; // Device Plan: pricing for 3+ lines is not confirmed
// Quebec is on admin standby for every other service. TELUS Business Mobility may be quoted there,
// subject to confirmed TELUS partner eligibility (a notice is added to every such quote).
export const TELUS_MOBILITY_STANDBY_EXEMPT: ProvinceCode[] = ["QC"];
export const TELUS_MOBILITY_QUEBEC_NOTICE = "Quebec: TELUS Business Mobility availability is subject to confirmed TELUS partner eligibility.";
export type TelusMobilityPlanType = "byod" | "device";
export const TELUS_MOBILITY_PLAN_LABELS: Record<TelusMobilityPlanType, string> = { byod: "Bring Your Own Device (BYOD)", device: "Device Plan" };
export const TELUS_MOBILITY_IDS = {
  byodFirst: "tmob-byod-first",
  byodAdditional: "tmob-byod-additional",
  deviceFirst: "tmob-device-first",
  deviceAdditional: "tmob-device-additional",
  iphone17: "tmob-dev-iphone-17",
  pixel11: "tmob-dev-pixel-11",
} as const;

function telusMobilityItem(id: string, kind: "mobility" | "device", name: string, monthlyCents: number, extra: Partial<CatalogueItem> = {}): CatalogueItem {
  return {
    id,
    provider: "telusmobility",
    kind,
    name,
    monthlyCents,
    provinces: TELUS_MOBILITY_PROVINCES,
    provincesConfirmed: true,
    termMonths: null,
    termConfirmed: true, // "no commitment term" is the confirmed position, not an unknown
    signupCreditCents: null,
    creditMonth: null,
    creditConfirmed: false,
    noSignupCredit: true,
    installFeeCents: null,
    promoExpires: null,
    active: true,
    ...extra,
  };
}

function telusMobilityItems(): CatalogueItem[] {
  const first = [{ text: "160 GB data in Canada and the USA", highlight: true }];
  const additional = [{ text: "120 GB data, Canada-wide" }];
  return [
    telusMobilityItem(TELUS_MOBILITY_IDS.byodFirst, "mobility", "TELUS Mobility BYOD - first line", 4000, { dataGb: 160, coverage: "Canada-USA", features: first }),
    telusMobilityItem(TELUS_MOBILITY_IDS.byodAdditional, "mobility", "TELUS Mobility BYOD - additional line", 3500, { dataGb: 120, coverage: "Canada-wide", features: additional }),
    telusMobilityItem(TELUS_MOBILITY_IDS.deviceFirst, "mobility", "TELUS Mobility Device Plan - first line", 5500, { dataGb: 160, coverage: "Canada-USA", features: first }),
    telusMobilityItem(TELUS_MOBILITY_IDS.deviceAdditional, "mobility", "TELUS Mobility Device Plan - second line", 5000, { dataGb: 120, coverage: "Canada-wide", features: additional, notes: "Device Plans are limited to two lines until pricing for three or more lines is confirmed." }),
    telusMobilityItem(TELUS_MOBILITY_IDS.iphone17, "device", "Apple iPhone 17", 1500),
    telusMobilityItem(TELUS_MOBILITY_IDS.pixel11, "device", "Google Pixel 11", 0),
  ];
}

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
      // Every Bell Business Internet package carries the $350 credit in month 2.
      termMonths: 36,
      termConfirmed: true,
      notes: "",
    }),
    // Quebec: loaded but on standby (settings.standbyProvinces) until an admin activates it.
    ...[5, 10, 15, 25].map((s) => bellQuebecInternet(s, 44.95)),
    bellQuebecInternet(50, 59.95),
    bellQuebecInternet(100, 59.95),
    bellQuebecInternet(1000, 69.95),
    bellQuebecInternet(1500, 74.95),
    bellQuebecInternet(3000, 84.95),
    bellQuebecInternet(8000, 149.95, {
      // Every Bell Business Internet package carries the $350 credit in month 2.
      termMonths: 36,
      termConfirmed: true,
      notes: "",
    }),
    {
      id: "bell-abbc-1500",
      provider: "bell",
      kind: "internet",
      name: "Bell Business Internet 1.5 Gbps",
      monthlyCents: 7500,
      provinces: ["AB", "BC"],
      provincesConfirmed: true,
      termMonths: 36,
      termConfirmed: true,
      // Bell Alberta / British Columbia: no sign-up credit (the CA$350 credit is Ontario only).
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: true,
      noSignupCredit: true,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      speedMbps: 1500,
      notes: "",
    },
    {
      id: "bell-landline",
      provider: "bell",
      kind: "landline",
      name: "Bell Business Landline",
      monthlyCents: 2871,
      provinces: ALL,
      provincesConfirmed: true,
      termMonths: 36,
      termConfirmed: true,
      // CA$150 one-time bill credit on the second invoice. It is a credit line,
      // never deducted from the recurring monthly price.
      signupCreditCents: 15000,
      creditMonth: 2,
      creditConfirmed: true,
      noCreditProvinces: ["AB", "BC"],
      installFeeCents: null,
      promoExpires: null,
      active: true,
      features: [
        { text: "All included calling features" },
        { text: "Call Display" },
        { text: "Call Waiting" },
        { text: "Call Forwarding" },
        { text: "Voicemail" },
      ],
      notes: "Available in Ontario, Alberta and British Columbia, subject to service availability.",
    },
    {
      id: "rogers-1500-fttb",
      provider: "rogers",
      kind: "internet",
      name: "Rogers Business Internet 1.5 Gbps (Bell FTTB area)",
      monthlyCents: 8000,
      provinces: ["ON"], // Alberta and BC now use the Western Canada price list
      provincesConfirmed: true,
      termMonths: 36,
      termConfirmed: true,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      speedMbps: 1500,
      area: "fttb",
      notes: "The Rogers CA$600 bill credit is a promotion (see promotions), not a catalogue credit.",
    },
    {
      id: "rogers-1500-nonfttb",
      provider: "rogers",
      kind: "internet",
      name: "Rogers Business Internet 1.5 Gbps (Bell non-FTTB area)",
      monthlyCents: 9000,
      provinces: ["ON"], // Alberta and BC now use the Western Canada price list
      provincesConfirmed: true,
      termMonths: 36,
      termConfirmed: true,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      speedMbps: 1500,
      area: "non_fttb",
      notes: "The Rogers CA$600 bill credit is a promotion (see promotions), not a catalogue credit.",
    },
    ...rogersWestItems(),
    ...xfinityItems(),
    {
      id: "rogers-mobile-40",
      provider: "rogers",
      kind: "mobility",
      name: "Rogers Mobility 160 GB (Canada-USA)",
      monthlyCents: 4000,
      provinces: ROGERS_MOBILITY_PROVINCES,
      provincesConfirmed: true,
      termMonths: null,
      termConfirmed: true,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      dataGb: 160,
      coverage: "Canada-USA",
      features: [{ text: "160 GB data in Canada and USA" }],
    },
    {
      id: "rogers-mobile-55",
      provider: "rogers",
      kind: "mobility",
      name: "Rogers Mobility Unlimited (Canada-USA-Mexico)",
      monthlyCents: 5500,
      provinces: ROGERS_MOBILITY_PROVINCES,
      provincesConfirmed: true,
      termMonths: null,
      termConfirmed: true,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      dataGb: null,
      coverage: "Canada-USA-Mexico, unlimited calling to 27 countries",
      features: [
        { text: "Unlimited data in Canada, USA and Mexico" },
        { text: "Unlimited international calling to 27 countries", highlight: true },
      ],
    },
    {
      id: "rogers-mobile-65",
      provider: "rogers",
      kind: "mobility",
      name: "Rogers Mobility Global Unlimited",
      monthlyCents: 6500,
      provinces: ROGERS_MOBILITY_PROVINCES,
      provincesConfirmed: true,
      termMonths: null,
      termConfirmed: true,
      signupCreditCents: null,
      creditMonth: null,
      creditConfirmed: false,
      installFeeCents: null,
      promoExpires: null,
      active: true,
      dataGb: null,
      coverage: "Global plan with unlimited data",
      features: [{ text: "Global plan with unlimited data" }],
    },
    // TELUS Internet (Alberta and British Columbia): an alternative where Bell or
    // Rogers service is unavailable. Supplied plans are RESIDENTIAL / unverified for
    // business use. No bill credit, contract term or installation fee is added until
    // TELUS confirms them (termConfirmed false, installFeeCents null, noSignupCredit).
    telusPlan("telus-internet-50", "TELUS Internet 50", 6000, 9500, 50, "50 Mbps download / 10 Mbps upload", "fibre"),
    telusPlan("telus-wireless-50", "Wireless Home Internet 50", 6500, 7000, 50, "Up to 50 Mbps download / up to 20 Mbps upload", "wireless"),
    telusPlan("telus-wireless-100", "Wireless Home Internet 100", 6500, 7500, 100, "Up to 100 Mbps download / up to 20 Mbps upload", "wireless"),
    // TELUS Business Mobility (nationwide): its own provider, separate from TELUS Internet above.
    ...telusMobilityItems(),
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
      provinces: ["ON"], // Western bundled prices already include the bundle discount
      confirmed: true,
      note: "The list of eligible Rogers cellphone plans is to be confirmed.",
    },
  ],
  // Statutory rates. Ontario (HST 13%), Alberta (GST 5%, no provincial sales
  // tax) and British Columbia (GST 5% + PST 7% = 12%, confirmed by the owner)
  // are verified. Quebec stays unconfirmed (standby). A province whose rates are unconfirmed can only be
  // previewed, never issued.
  taxRates: [
    { province: "ON", components: [{ name: "HST", rateBps: 1300 }], confirmed: true },
    { province: "AB", components: [{ name: "GST", rateBps: 500 }], confirmed: true },
    {
      province: "BC",
      components: [
        { name: "GST", rateBps: 500 },
        { name: "PST", rateBps: 700 },
      ],
      confirmed: true,
    },
    // Saskatchewan: GST 5% + PST 6%. Manitoba: GST 5% + RST 7% (statutory rates).
    { province: "SK", components: [{ name: "GST", rateBps: 500 }, { name: "PST", rateBps: 600 }], confirmed: true },
    { province: "MB", components: [{ name: "GST", rateBps: 500 }, { name: "RST", rateBps: 700 }], confirmed: true },
    // Atlantic provinces (HST) and the territories (GST only): statutory rates, used for
    // TELUS Business Mobility. NS HST is 14% (reduced from 15% on 1 April 2025).
    { province: "NB", components: [{ name: "HST", rateBps: 1500 }], confirmed: true },
    { province: "NL", components: [{ name: "HST", rateBps: 1500 }], confirmed: true },
    { province: "NS", components: [{ name: "HST", rateBps: 1400 }], confirmed: true },
    { province: "PE", components: [{ name: "HST", rateBps: 1500 }], confirmed: true },
    { province: "YT", components: [{ name: "GST", rateBps: 500 }], confirmed: true },
    { province: "NT", components: [{ name: "GST", rateBps: 500 }], confirmed: true },
    { province: "NU", components: [{ name: "GST", rateBps: 500 }], confirmed: true },
    // GST 5% + QST 9.975%: standard published rates, NOT confirmed. Must be
    // confirmed by an admin before any Quebec quote is issued.
    {
      province: "QC",
      components: [
        { name: "GST", rateBps: 500 },
        { name: "QST", rateBps: 997.5 },
      ],
      confirmed: false,
      // Statutory rates, usable for TELUS Business Mobility only (Quebec stays on standby for all else).
      confirmedFor: ["telusmobility"],
    },
  ],
  // Prices are before tax (the Winsalot quotation template states "Monthly cost
  // before tax", confirmed by the account owner 2026-12-17).
  settings: { priceTaxTreatment: "exclusive", priceTaxTreatmentConfirmed: true, standbyProvinces: ["QC"] },
};

export function isProvinceOnStandby(cat: Catalogue, province: ProvinceCode): boolean {
  return cat.settings.standbyProvinces.includes(province);
}

// Admin action: opens a standby province for quoting. Pure - callers persist
// the result and write the audit-log entry. Never mutates the input.
export function activateProvince(cat: Catalogue, province: ProvinceCode): Catalogue {
  return { ...cat, settings: { ...cat.settings, standbyProvinces: cat.settings.standbyProvinces.filter((p) => p !== province) } };
}

// Provinces open for quoting right now.
// Provinces open for a given provider: the generally open ones plus any standby province that
// provider is explicitly exempt for. Other providers' provincial restrictions are unchanged.
export function quotableProvincesFor(cat: Catalogue, provider: ProviderKey): ProvinceCode[] {
  const open = quotableProvinces(cat);
  return provider === "telusmobility" ? [...open, ...TELUS_MOBILITY_STANDBY_EXEMPT.filter((p) => !open.includes(p))] : open;
}

export function quotableProvinces(cat: Catalogue): ProvinceCode[] {
  return (["ON", "AB", "BC", "SK", "MB", "QC", "NB", "NL", "NS", "PE", "YT", "NT", "NU"] as ProvinceCode[]).filter((p) => !isProvinceOnStandby(cat, p));
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-CA")}.${String(abs % 100).padStart(2, "0")}`;
}

// Rogers and TELUS plans are shown and quoted ONLY once their pricing and provincial
// availability are confirmed.
export function isOffered(item: CatalogueItem): boolean {
  return item.provider === "bell" || item.provincesConfirmed;
}

// THE display order for packages: internet first (lowest to highest speed, then
// price), then mobility, then landline; ties keep catalogue order. The package
// selection list, generated quotation options, email, PDF and the pricing page
// all use this one ordering.
const KIND_RANK: Record<ProductKind, number> = { internet: 0, mobility: 1, device: 2, landline: 3 };
export function displaySorted(items: CatalogueItem[]): CatalogueItem[] {
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) =>
      KIND_RANK[a.item.kind] - KIND_RANK[b.item.kind] ||
      (a.item.kind === "internet" ? (a.item.speedMbps ?? 0) - (b.item.speedMbps ?? 0) || a.item.monthlyCents - b.item.monthlyCents : 0) ||
      a.idx - b.idx,
    )
    .map((x) => x.item);
}

// Position of an item id in the display order (unknown ids sort last).
export function displayRank(cat: Catalogue, id: string): number {
  const i = displaySorted(cat.items).findIndex((x) => x.id === id);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

// `addressType` defaults to "commercial", so every existing caller keeps seeing the
// business catalogue only; Xfinity Residential plans appear only for "residential".
export function itemsFor(cat: Catalogue, provider: ProviderKey, kind: ProductKind, province: ProvinceCode, asOf: string, addressType: AddressType = "commercial"): CatalogueItem[] {
  return displaySorted(cat.items).filter(
    (i) => i.active && isOffered(i) && i.provider === provider && i.kind === kind && i.provinces.includes(province) && (!i.promoExpires || i.promoExpires >= asOf) && (i.line === "xfinity") === (addressType === "residential")
  );
}

// Whether a provider has anything quotable in a province.
export function providerAvailableIn(cat: Catalogue, provider: ProviderKey, province: ProvinceCode, asOf: string, addressType: AddressType = "commercial"): boolean {
  return (["internet", "mobility", "device", "landline"] as ProductKind[]).some((k) => itemsFor(cat, provider, k, province, asOf, addressType).length > 0);
}
