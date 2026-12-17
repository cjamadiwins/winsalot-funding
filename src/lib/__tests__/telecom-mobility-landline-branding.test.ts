import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { TELECOM_BRAND_LINES, TELECOM_NOT_DEALER_NOTICE } from "../telecom/config";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText } from "../telecom/quote-document";
import { buildQuote, type ProviderSelection, type QuoteMode } from "../telecom/quote-engine";
import { renderQuotePdf } from "../telecom/quote-pdf";

const ASOF = "2026-12-17";
const cust = { businessName: "Test Co", contactName: "Pat Tester", email: "pat@test.invalid", phone: "", serviceAddress: "1 Test St", city: "Toronto" };
const doc = (mode: QuoteMode, selections: { bell?: ProviderSelection; rogers?: ProviderSelection }, province: "ON" | "AB" | "BC" = "ON") => ({
  ...buildQuoteDocument({ ref: "WQ-2026-000009", issuedOn: ASOF, validityDays: 30, customer: cust, input: { province, mode, selections, asOf: ASOF }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS }),
  isPreview: false,
  previewReason: null,
});
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("standard Winsalot branding", () => {
  it("is exactly the four approved lines", () => {
    expect([...TELECOM_BRAND_LINES]).toEqual([
      "Winsalot Corp.",
      "Business Telecommunications Solutions",
      "Tel: 647-300-1270",
      "Prepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.",
    ]);
  });
  it("never calls Winsalot an authorized reseller or dealer", () => {
    expect(TELECOM_NOT_DEALER_NOTICE).toMatch(/not presented as a directly authorized Bell or Rogers dealer or reseller/);
    for (const m of ["bell", "rogers", "compare"] as const) {
      const d = doc(m, { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } });
      // The only mention allowed is the "not presented as ..." disclaimer itself.
      const all = (buildQuoteEmailText(d, "A").body + buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" })).split(TELECOM_NOT_DEALER_NOTICE).join("");
      expect(all).not.toMatch(/authorized/i);
      expect(all).not.toMatch(/\b(reseller|dealer)\b/i);
    }
  });
  it("is applied to the text email, HTML email and PDF, even for a quotation frozen with old brand lines", async () => {
    const frozen = { ...doc("bell", { bell: { internetId: "bell-on-100" } }), brandLines: ["Winsalot Corp.", "On behalf of Sarsh Solutions, a Bell and Rogers Sales Partner"] };
    const text = buildQuoteEmailText(frozen, "A").body;
    const html = buildQuoteEmailHtml(frozen, "A", { siteUrl: "https://x.test" });
    for (const out of [text, html]) {
      expect(out).toContain("Business Telecommunications Solutions");
      expect(out).toContain(TELECOM_BRAND_LINES[3]);
      expect(out).not.toContain("Sales Partner");
    }
    expect((await renderQuotePdf(frozen)).subarray(0, 4).toString()).toBe("%PDF");
  }, 30000);
  it("keeps the provider logos in the HTML email", () => {
    const d = doc("compare", { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } });
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    expect(html).toContain("/telecom-logos/bell-logo.jpg");
    expect(html).toContain("/telecom-logos/rogers-logo.jpg");
  });
});

describe("Rogers Mobility plans", () => {
  const cases: [string, number, string][] = [
    ["rogers-mobile-40", 4000, "160 GB data in Canada and USA"],
    ["rogers-mobile-55", 5500, "Unlimited data in Canada, USA and Mexico"],
    ["rogers-mobile-65", 6500, "Global plan with unlimited data"],
  ];
  for (const [id, cents, feature] of cases) {
    it(`${id}: before-tax price, ON HST and after-tax total; no term`, () => {
      const r = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { mobileLines: [{ planId: id, qty: 1 }] } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
      expect(r.subtotalCents).toBe(cents);
      expect(r.taxes).toEqual([{ name: "HST", cents: Math.round(cents * 0.13) }]);
      expect(r.monthlyTotalCents).toBe(cents + Math.round(cents * 0.13));
      expect(r.termMonths).toBeNull();
      const d = doc("rogers", { rogers: { mobileLines: [{ planId: id, qty: 1 }] } });
      const p = d.providers[0];
      expect(p.term).toBe("");
      expect(p.planDetails?.[0].features.map((f) => f.text)).toContain(feature);
      const text = buildQuoteEmailText(d, "A").body;
      const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
      expect(text).toContain("per month before tax");
      expect(text).toContain("per month after tax");
      expect(html).toContain("Monthly price (before tax)");
      expect(html).toContain("HST");
      expect(html).toContain("Monthly total (after tax)");
      expect(text + html).not.toMatch(/36|month term|commitment|contract/i);
    });
  }
  it("shows each province's own taxes (AB GST, BC GST + PST)", () => {
    const sel = { rogers: { mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }] } };
    expect(buildQuote({ province: "AB", mode: "rogers", selections: sel, asOf: ASOF }, MOCK_CATALOGUE).quotes[0].taxes.map((t) => t.name)).toEqual(["GST"]);
    expect(buildQuote({ province: "BC", mode: "rogers", selections: sel, asOf: ASOF }, MOCK_CATALOGUE).quotes[0].taxes.map((t) => t.name)).toEqual(["GST", "PST"]);
  });
  it("highlights unlimited calling to 27 countries on the $55 plan only, in email, PDF model and builder", () => {
    const d = doc("rogers", { rogers: { mobileLines: [40, 55, 65].map((n) => ({ planId: `rogers-mobile-${n}`, qty: 1 })), layout: "separate" } });
    const highlighted = d.providers.flatMap((p) => (p.planDetails ?? []).flatMap((x) => x.features.filter((f) => f.highlight).map((f) => f.text)));
    expect(highlighted).toEqual(["Unlimited international calling to 27 countries"]);
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    expect(html).toContain("Unlimited international calling to 27 countries");
    expect(html.match(/border-left:3px solid #15803d;color:#14532d/g)).toHaveLength(1);
    expect(buildQuoteEmailText(d, "A").body).toContain("**Unlimited international calling to 27 countries**");
    expect(read("src/components/telecom/QuoteBuilder.tsx")).toMatch(/PlanFeatures/);
  });
  it("a combined internet + mobility option keeps the term on the internet service only", () => {
    const d = doc("rogers", { rogers: { internetId: "rogers-1500-fttb", mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }], layout: "combined" } });
    expect(d.providers[0].term).toBe("36-month term (internet service only)");
  });
});

describe("Bell Business Landline", () => {
  const sel = (qty: number) => ({ bell: { landlineQty: qty } });
  it("is $28.71 before tax with the four features and the all-calling-features line", () => {
    const l = MOCK_CATALOGUE.items.find((i) => i.id === "bell-landline")!;
    expect(l.monthlyCents).toBe(2871);
    expect(l.features?.map((f) => f.text)).toEqual(["All included calling features", "Call Display", "Call Waiting", "Call Forwarding", "Voicemail"]);
  });
  it("the CA$150 credit is one-time, on the second invoice, never deducted from the monthly price", () => {
    const r = buildQuote({ province: "ON", mode: "bell", selections: sel(3), asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(r.subtotalCents).toBe(3 * 2871);
    expect(r.monthlyTotalCents).toBe(Math.round(3 * 2871 * 1.13));
    expect(r.appliedCreditsCents).toBe(15000); // once, not per line
    expect(r.credits[0]).toMatchObject({ cents: 15000, month: 2, applied: true, kind: "landline" });
  });
  it("is shown in green in email, PDF model and builder with the exact wording", async () => {
    const d = doc("bell", sel(1));
    expect(d.providers[0].billCredits?.[0].text).toBe("CA$150.00 one-time bill credit applied to your second invoice");
    expect(d.providers[0].credits).toEqual([]); // no duplicate plain-text credit line
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    expect(html).toMatch(/color:#15803d">CA\$150\.00 one-time bill credit applied to your second invoice/);
    expect(buildQuoteEmailText(d, "A").body).toContain("CA$150.00 one-time bill credit applied to your second invoice");
    for (const f of ["Call Display", "Call Waiting", "Call Forwarding", "Voicemail"]) expect(html).toContain(f);
    expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
    expect(read("src/components/telecom/QuoteBuilder.tsx")).toMatch(/border-emerald-600 bg-emerald-50[^"]*" data-bill-credit=\{c\.kind\}/);
    expect(read("src/components/telecom/PromotionBanner.tsx")).toMatch(/LandlineCreditBanner/);
  }, 30000);
  it("leaves internet pricing and the $350 internet credit untouched", () => {
    const r = buildQuote({ province: "ON", mode: "bell", selections: { bell: { internetId: "bell-on-1000" } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(r.subtotalCents).toBe(6995);
    expect(r.appliedCreditsCents).toBe(35000);
  });
});
