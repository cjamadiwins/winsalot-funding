// Business Telecom workspace: static, non-commercial configuration only.
// Prices, taxes, terms, credits and commissions are NOT here - those live in
// admin-editable database tables (Phase 3+) and are never hardcoded.
// Deliberately imports nothing from other CRM libs so telecom can never be
// coupled to (or break) existing lead-generation code.

// Kill switch. Telecom routes, nav and access checks are completely inert
// unless this is explicitly "true" in the environment, so merging this code
// changes nothing in any environment that has not opted in.
export function isTelecomEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.TELECOM_ENABLED === "true";
}

export const TELECOM_BASE_PATH = "/telecom";

export type TelecomProviderKey = "bell" | "rogers" | "telus" | "telusmobility";

// Brand accents only. No logo is bundled until Winsalot supplies approved
// artwork and confirms brand-usage permission; until then providers render
// as neutral text wordmarks in these accent colours.
export const TELECOM_PROVIDERS: Record<
  TelecomProviderKey,
  { key: TelecomProviderKey; name: string; accent: string; accentSoft: string; href: string; tagline: string }
> = {
  bell: { key: "bell", name: "Bell Business", accent: "#00549A", accentSoft: "#e6f0f9", href: "/telecom/bell", tagline: "Business Internet, Landline" },
  rogers: { key: "rogers", name: "Rogers Business", accent: "#DA291C", accentSoft: "#fdeceb", href: "/telecom/rogers", tagline: "Business Internet, Mobility" },
  // TELUS purple #4B286D with green #66CC00 as the secondary accent. Alberta and
  // British Columbia only, offered when Bell or Rogers service is unavailable.
  telus: { key: "telus", name: "TELUS Internet", accent: "#4B286D", accentSoft: "#f1ebf6", href: "/telecom/telus", tagline: "Internet, Wireless Home Internet (AB & BC)" },
  // TELUS Business Mobility: nationwide, kept separate from TELUS Internet. Same TELUS logo and purple.
  telusmobility: { key: "telusmobility", name: "TELUS Business Mobility", accent: "#4B286D", accentSoft: "#f1ebf6", href: "/telecom/telus-mobility", tagline: "BYOD and Device Plans, nationwide" },
};

// Rogers Xfinity Residential (Alberta and British Columbia): shown on residential
// quotes, emails, PDFs, referrals and orders. Rogers red and the Rogers logo; no
// separate Xfinity artwork has been supplied.
export const ROGERS_XFINITY_NAME = "Rogers Xfinity Residential Internet";
// Official Rogers Xfinity logo (margins trimmed, colours and proportions untouched).
// Used ONLY for Rogers residential internet in AB/BC; every other Rogers service keeps the Rogers logo.
export const ROGERS_XFINITY_LOGO_ASSET = "/telecom-logos/rogers-xfinity-logo.jpg";
export const ROGERS_XFINITY_LOGO_ASPECT = 800 / 285;
export const ROGERS_XFINITY_NOTICE =
  "Rogers Xfinity Residential is for internet and TV service at a residential address, including eligible home-based businesses. Service availability, eligibility and terms are confirmed by Rogers.";
export const ROGERS_XFINITY_CROSS_SELL_NOTE =
  "Cross-sell pricing applies only where cross-sell eligibility with an existing qualifying Rogers service is confirmed.";

// Secondary TELUS brand colour (green), used for rules and highlights beside the purple.
export const TELUS_GREEN = "#66CC00";

export type TelecomProvinceStatus = "active" | "initial" | "planned" | "standby" | "excluded";

// Ontario, Alberta and British Columbia are active for quoting; Quebec pricing
// is loaded but on standby until an admin activates it. Status only - eligibility
// rules per package come from the catalogue in Phase 3.
export const TELECOM_PROVINCES: { code: string; name: string; status: TelecomProvinceStatus }[] = [
  { code: "ON", name: "Ontario", status: "active" },
  { code: "AB", name: "Alberta", status: "active" },
  { code: "BC", name: "British Columbia", status: "active" },
  { code: "SK", name: "Saskatchewan", status: "active" },
  { code: "MB", name: "Manitoba", status: "active" },
  { code: "QC", name: "Quebec", status: "standby" },
];

export const TELECOM_INITIAL_PROVINCE_CODE = "ON";

export function isTelecomProvinceServiceable(code: string | null | undefined): boolean {
  const p = TELECOM_PROVINCES.find((x) => x.code === (code ?? "").trim().toUpperCase());
  return !!p && p.status !== "excluded" && p.status !== "standby";
}

// Campaign category + ownership (data defaults used when telecom campaigns are
// created in Phase 2).
export const TELECOM_CAMPAIGN_CATEGORY = "Business Telecom";
export const TELECOM_CAMPAIGN_OWNER = "Winsalot Corp.";
export const TELECOM_PARTNER_NAME = "Harsimran Singh";
export const TELECOM_PARTNER_TITLE = "Mr.";
export const TELECOM_PARTNER_COMPANY = "Sarsh Solutions";

// Required on every customer-facing telecom artefact.
export const TELECOM_NOT_DEALER_NOTICE =
  "Winsalot Corp. is not presented as a directly authorized Bell or Rogers dealer or reseller. Services are arranged through our partner and are subject to service availability, eligibility and final provider approval.";

// Branding printed on every customer-facing quotation and email. This is
// descriptive wording only; it is never combined with a claim that Winsalot
// is an authorized dealer (TELECOM_NOT_DEALER_NOTICE stays on every artefact).
// Benefits included with every Bell and Rogers Business Internet package (not
// landline or mobility). The installation fee is WAIVED: it is shown as a
// benefit and is never added to any total.
// Every Bell and Rogers business package carries a 3-year commitment (confirmed).
export const TELECOM_CONTRACT_TERM_MONTHS = 36;

// Promotional credit banners (campaign dashboards, pricing pages). Same green
// styling for both providers. The Bell amount mirrors the catalogue credit; the
// Rogers amount comes from the active Rogers promotion.
export const TELECOM_CREDIT_BANNERS = {
  bell: { amountCents: 35000, qualifier: "Ontario Business Internet · 36-month commitment" },
  rogers: { amountCents: 60000, qualifier: "Eligible Rogers Business Internet · 3- or 5-year commitment" },
} as const;
export const TELECOM_CREDIT_BANNER_TIMING = "Applied to your second invoice.";

// Bell Business Landline one-time bill credit (same green banner style). The
// amount mirrors the catalogue credit on the landline; it is never deducted
// from the recurring monthly price.
export const TELECOM_LANDLINE_CREDIT_BANNER = {
  amountCents: 15000,
  qualifier: "Bell Business Landline · one-time credit, not deducted from the monthly price",
} as const;

export const TELECOM_INTERNET_BENEFITS = {
  heading: "Included with your internet package",
  modem: "Modem included",
  installLabel: "Professional installation",
  // Original (waived) installation fee per provider; shown struck through
  // with FREE beside it and never added to any total.
  installWaivedCents: { bell: 12500, rogers: 9999 },  // Bell and Rogers only: no TELUS installation terms are stated
} as const;

// Standard branding block for every customer-facing Bell and Rogers telecom
// email and quotation (HTML email, plain-text email and PDF). Line 0 is the
// company name, line 1 the tagline, line 2 the business phone (clickable in
// HTML and PDF), line 3 the preparation statement. Never
// paired with an "authorized dealer / reseller" claim.
export const TELECOM_PHONE_DISPLAY = "647-300-1270";
export const TELECOM_PHONE_HREF = "tel:+16473001270";
export const TELECOM_PHONE_LINE = `Tel: ${TELECOM_PHONE_DISPLAY}`;
export const TELECOM_BRAND_LINES = [
  "Winsalot Corp.",
  "Business Telecommunications Solutions",
  TELECOM_PHONE_LINE,
  "Prepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.",
] as const;

export type TelecomNavLink = { label: string; href: string };

export const TELECOM_NAV_LINKS: TelecomNavLink[] = [
  { label: "Telecom Overview", href: "/telecom" },
  { label: "Bell Business", href: "/telecom/bell" },
  { label: "Rogers Business", href: "/telecom/rogers" },
  { label: "TELUS Internet", href: "/telecom/telus" },
  { label: "TELUS Mobility", href: "/telecom/telus-mobility" },
  { label: "Telecom Call Lists", href: "/telecom/call-lists" },
  { label: "Pricing Catalogue", href: "/telecom/pricing" },
  { label: "Customer Quotations", href: "/telecom/quotes" },
  { label: "Customer Orders", href: "/telecom/orders" },
  { label: "Partner Submissions", href: "/telecom/submissions" },
  { label: "Sales & Commissions", href: "/telecom/sales" },
];

// Extra links shown to Lead Gen ADMINS only. These pages hold Winsalot Corp.'s
// partner commission rates and earnings, which agents and clients never see.
export const TELECOM_ADMIN_NAV_LINKS: TelecomNavLink[] = [
  { label: "Commission Dashboard", href: "/telecom/commissions" },
  { label: "Promotions", href: "/telecom/promotions" },
  { label: "Partner Settings", href: "/telecom/settings" },
];

// Official provider artwork. Left null until Winsalot supplies approved Bell
// and Rogers files AND confirms brand-usage permission; then drop the files
// in public/telecom-logos/ and set the paths here. While null, every logo
// slot renders a neutral text wordmark in the provider's accent colour.
export const TELECOM_LOGO_ASSETS: Record<TelecomProviderKey, string | null> = {
  bell: "/telecom-logos/bell-logo.jpg",
  rogers: "/telecom-logos/rogers-logo.jpg",
  telus: "/telecom-logos/telus-logo.jpg",
  telusmobility: "/telecom-logos/telus-logo.jpg", // the existing TELUS logo
};

// Width / height of each logo file (margins trimmed, artwork and brand colours
// untouched). Both are rendered at the SAME height so the two campaigns read
// as equals; width follows the artwork's own proportions.
export const TELECOM_LOGO_ASPECT: Record<TelecomProviderKey, number> = {
  bell: 727 / 458,
  rogers: 996 / 294,
  telus: 1007 / 198,
  telusmobility: 1007 / 198,
};

export type TelecomProviderFilter = TelecomProviderKey | "all";

export function parseProviderFilter(value: string | string[] | undefined | null): TelecomProviderFilter {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "bell" || v === "rogers" || v === "telus" || v === "telusmobility" ? v : "all";
}

// Saved Quotations list filter (independent of the campaign switcher).
export type QuoteListFilter = "all" | "bell" | "rogers" | "telus" | "telusmobility" | "both";
export const QUOTE_LIST_FILTERS: { key: QuoteListFilter; label: string }[] = [
  { key: "all", label: "All Quotations" },
  { key: "bell", label: "Bell" },
  { key: "rogers", label: "Rogers" },
  { key: "telus", label: "TELUS" },
  { key: "telusmobility", label: "TELUS Mobility" },
  { key: "both", label: "Bell & Rogers" },
];
// Stored quote mode for each filter ("compare" = Bell & Rogers combined).
export const QUOTE_LIST_MODE: Record<Exclude<QuoteListFilter, "all">, "bell" | "rogers" | "telus" | "telusmobility" | "compare"> = { bell: "bell", rogers: "rogers", telus: "telus", telusmobility: "telusmobility", both: "compare" };
export function parseQuoteListFilter(value: string | string[] | undefined | null): QuoteListFilter {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "bell" || v === "rogers" || v === "telus" || v === "telusmobility" || v === "both" ? v : "all";
}

// HTML for brand/signature lines: escaped, with the phone number as a tap-to-call link.
export function brandLinesHtml(lines: readonly string[], esc: (v: string) => string): string {
  return lines
    .map((l) => (l === TELECOM_PHONE_LINE ? `Tel: <a href="${TELECOM_PHONE_HREF}" style="color:inherit;text-decoration:underline">${esc(TELECOM_PHONE_DISPLAY)}</a>` : esc(l)))
    .join("<br>");
}

// INTERNAL ONLY: the providers' own business-internet availability pages,
// opened from the Service Availability Checker on the Bell/Rogers campaign
// pages. Never import these into quote, email, PDF or order-summary code.
export const TELECOM_AVAILABILITY_URLS: Record<"bell" | "rogers", string> = {
  bell: "https://business.bell.ca/shop/small-business/internet/packages",
  rogers: "https://www.rogers.com/business/internet-services/internet",
};

// INTERNAL ONLY: TELUS fibre availability page, offered next to Bell quoting in
// Alberta and British Columbia as a preliminary check. Never import into quote,
// email, PDF or order-summary code, and never show TELUS branding to customers.
export const TELECOM_TELUS_FIBRE_URL = "https://www.telus.com/en/business/small/internet/business-internet-plans";
export const TELECOM_TELUS_FIBRE_LABEL = "Check Fibre Availability – AB & BC";
export const TELECOM_TELUS_FIBRE_NOTE = "Preliminary fibre availability check. Final Bell service eligibility requires confirmation from our sales partner.";

// TELUS quotes. TELUS is NOT a confirmed sales-partner relationship, so none of
// the Bell/Rogers partner wording is ever reused for it.
export const TELUS_BRAND_LINES = [
  "Winsalot Corp.",
  "Business Telecommunications Solutions",
  TELECOM_PHONE_LINE,
] as const;
export const TELUS_NOT_AUTHORIZED_NOTICE =
  "Winsalot Corp. is not presented as an authorized TELUS dealer, reseller or sales partner. TELUS service is subject to service availability, eligibility and final approval by TELUS.";
export const TELUS_RESIDENTIAL_NOTICE =
  "These TELUS plans are residential plans. Their eligibility for business use is subject to confirmation by TELUS.";
// INTERNAL ONLY (quote builder): TELUS availability pages.
export const TELECOM_TELUS_BUSINESS_URL = TELECOM_TELUS_FIBRE_URL;
export const TELECOM_TELUS_WIRELESS_URL = "https://www.telus.com/WirelessHomeInternet";
export const TELECOM_TELUS_BUSINESS_LABEL = "TELUS – Business Internet Availability";
export const TELECOM_TELUS_WIRELESS_LABEL = "TELUS – Wireless Home Internet Availability";

// TELUS Business Mobility quotes. Same TELUS footer and not-authorized wording as TELUS
// Internet: no Bell/Rogers "sales partner" line is reused, because no TELUS sales-partner
// relationship is confirmed anywhere in this system.
export const TELUS_MOBILITY_NOTICE =
  "TELUS Business Mobility is available across Canada, subject to service availability. Pricing is before tax; provincial taxes are shown on this quotation.";
export const TELUS_MOBILITY_BYOD_NOTE = "Bring Your Own Device: the customer supplies their own compatible device.";

// TELUS Business Mobility keeps the standard Winsalot sales-partner footer. The partner line
// does not name Bell and Rogers, and it never claims Winsalot is an authorized TELUS dealer.
export const TELUS_MOBILITY_BRAND_LINES = [
  "Winsalot Corp.",
  "Business Telecommunications Solutions",
  TELECOM_PHONE_LINE,
  "Prepared on behalf of Sarsh Solutions, a sales partner.",
] as const;
export const TELUS_MOBILITY_DEALER_NOTICE =
  "Winsalot Corp. is not presented as a directly authorized TELUS dealer or reseller. Services are arranged through our partner and are subject to service availability, eligibility and final provider approval.";
