import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { itemsFor, MOCK_CATALOGUE, providerAvailableIn, quotableProvinces, rogersWestId, type ProvinceCode } from "../telecom/catalogue";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { buildQuote } from "../telecom/quote-engine";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote, ROGERS_BUNDLE_NOTICE } from "../telecom/quote-document";
import { renderQuotePdf } from "../telecom/quote-pdf";

const AS_OF = "2026-12-17";
// Independent copy of the supplied price list: speed -> [3yr solo, 3yr bundle, 5yr solo, 5yr bundle].
const PRICES: Record<number, [number, number, number, number]> = {
  75: [65, 65, 55, 55], 300: [80, 70, 70, 60], 750: [85, 75, 75, 65], 1000: [85, 75, 75, 65], 1500: [95, 85, 80, 70], 2000: [100, 90, 80, 70],
};
const TAX: Record<string, { name: string; bps: number }[]> = {
  AB: [{ name: "GST", bps: 500 }],
  BC: [{ name: "GST", bps: 500 }, { name: "PST", bps: 700 }],
  SK: [{ name: "GST", bps: 500 }, { name: "PST", bps: 600 }],
  MB: [{ name: "GST", bps: 500 }, { name: "RST", bps: 700 }],
};
const WEST = ["AB", "BC", "SK", "MB"] as const;
const customer = { businessName: "Test Co", contactName: "Pat", email: "p@test.invalid", phone: "", serviceAddress: "1 Test St", city: "Regina" };
const doc = (province: ProvinceCode, ids: string[]) => buildQuoteDocument({
  ref: "WQ-TEST", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS,
  input: { province, mode: "rogers", asOf: AS_OF, selections: { rogers: { internetIds: ids, layout: "separate" } } },
});
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;

describe("Rogers Western Canada price list: every combination", () => {
  for (const prov of WEST) {
    it(`${prov}: 24 packages with the correct price, term, tax and credit`, () => {
      expect(itemsFor(MOCK_CATALOGUE, "rogers", "internet", prov, AS_OF)).toHaveLength(24);
      let n = 0;
      for (const [speedStr, prices] of Object.entries(PRICES)) {
        const speed = Number(speedStr);
        ([[3, false], [3, true], [5, false], [5, true]] as const).forEach(([years, bundled], k) => {
          const price = prices[k];
          const id = rogersWestId(speed, years, bundled);
          const q = buildQuote({ province: prov, mode: "rogers", asOf: AS_OF, selections: { rogers: { internetId: id } } }, MOCK_CATALOGUE).quotes[0];
          expect(q.errors, id).toEqual([]);
          expect(q.subtotalCents, id).toBe(price * 100);
          expect(q.termMonths, id).toBe(years * 12);
          expect(q.discounts, id).toEqual([]); // bundled prices already include the bundle discount
          const tax = TAX[prov].map((t) => Math.round((price * 100 * t.bps) / 10000));
          expect(q.taxes.map((t) => t.name), id).toEqual(TAX[prov].map((t) => t.name));
          expect(q.taxes.map((t) => t.cents), id).toEqual(tax);
          expect(q.monthlyTotalCents, id).toBe(price * 100 + tax.reduce((a, b) => a + b, 0));
          const d = doc(prov, [id]).providers[0];
          expect(d.subtotal).toBe(dollars(price * 100));
          expect(d.term).toBe(`${years * 12}-month term`);
          expect(d.internetRows.find((r) => r.label === "Contract length")?.value).toBe(`${years * 12} months`);
          expect(d.billCredits?.map((c) => c.text), id).toEqual(["CA$600.00 one-time bill credit applied to your bill"]);
          expect(d.bundleNotice, id).toBe(bundled ? ROGERS_BUNDLE_NOTICE : undefined);
          expect(d.internetRows.find((r) => r.label === "Pricing")?.value.startsWith(bundled ? "Bundled" : "Internet only"), id).toBe(true);
          n++;
        });
      }
      expect(n).toBe(24);
    });
  }
  it("Saskatchewan and Manitoba are open, Rogers-only, and taxed correctly", () => {
    expect(quotableProvinces(MOCK_CATALOGUE)).toEqual(["ON", "AB", "BC", "SK", "MB", "NB", "NL", "NS", "PE", "YT", "NT", "NU"]);
    for (const p of ["SK", "MB"] as const) {
      expect(MOCK_CATALOGUE.taxRates.find((t) => t.province === p)?.confirmed).toBe(true);
      expect(providerAvailableIn(MOCK_CATALOGUE, "rogers", p, AS_OF)).toBe(true);
      expect(providerAvailableIn(MOCK_CATALOGUE, "bell", p, AS_OF)).toBe(false);
      expect(providerAvailableIn(MOCK_CATALOGUE, "telus", p, AS_OF)).toBe(false);
    }
    // SK $65 -> GST 3.25 + PST 3.90 = 72.15 ; MB $65 -> GST 3.25 + RST 4.55 = 72.80
    expect(buildQuote({ province: "SK", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetId: "rogers-w-75-3y-solo" } } }, MOCK_CATALOGUE).quotes[0].monthlyTotalCents).toBe(7215);
    expect(buildQuote({ province: "MB", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetId: "rogers-w-75-3y-solo" } } }, MOCK_CATALOGUE).quotes[0].monthlyTotalCents).toBe(7280);
  });
  it("Ontario Rogers pricing and the $10 mobility discount are unchanged; western ids are not quotable in Ontario", () => {
    const on = buildQuote({ province: "ON", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetIds: ["rogers-1500-fttb", "rogers-1500-nonfttb"], layout: "separate" } } }, MOCK_CATALOGUE).quotes;
    expect(on.map((q) => [q.subtotalCents, q.monthlyTotalCents, q.termMonths])).toEqual([[8000, 9040, 36], [9000, 10170, 36]]);
    const combined = buildQuote({ province: "ON", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetId: "rogers-1500-fttb", mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }], layout: "combined" } } }, MOCK_CATALOGUE).quotes[0];
    expect(combined.discounts).toHaveLength(1);
    expect(buildQuote({ province: "ON", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetId: "rogers-w-75-3y-solo" } } }, MOCK_CATALOGUE).quotes[0].errors.join()).toMatch(/not available in ON/);
    // In the west the $10 rule is NOT stacked on top of bundled prices.
    const west = buildQuote({ province: "AB", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetId: "rogers-w-300-3y-bundle", mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }], layout: "combined" } } }, MOCK_CATALOGUE).quotes[0];
    expect(west.discounts).toEqual([]);
    // the cellphone is a separate, visible line
    expect(west.lines.map((l) => [l.kind, l.totalCents])).toEqual([["internet", 7000], ["mobility", 4000]]);
  });
  it("Bell and TELUS are not touched", () => {
    expect(buildQuote({ province: "AB", mode: "bell", asOf: AS_OF, selections: { bell: { internetId: "bell-abbc-1500" } } }, MOCK_CATALOGUE).quotes[0].subtotalCents).toBe(7500);
    expect(buildQuote({ province: "BC", mode: "telus", asOf: AS_OF, selections: { telus: { internetId: "telus-internet-50" } } }, MOCK_CATALOGUE).quotes[0].subtotalCents).toBe(6000);
  });
});

describe("customer-facing Rogers western quotes", () => {
  const d = doc("SK", ["rogers-w-300-3y-bundle", "rogers-w-300-5y-solo"]);
  it("email, plain text and PDF carry price, term, green credit, bundle disclosure, Winsalot branding and phone", async () => {
    const html = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://x.test" });
    const text = buildQuoteEmailText(d, "Agent").body;
    expect(d.providers).toHaveLength(2);
    expect(text).toContain("$70.00 per month before tax + GST $3.50 + PST $4.20 = $77.70 per month after tax (36-month term)");
    expect(text).toContain(ROGERS_BUNDLE_NOTICE);
    expect(html).toContain(ROGERS_BUNDLE_NOTICE);
    expect((html.match(new RegExp(ROGERS_BUNDLE_NOTICE.slice(0, 30), "g")) ?? []).length).toBe(1); // only the bundled option
    expect(html).toMatch(/color:#15803d">CA\$600\.00 one-time bill credit applied to your bill/);
    expect(html).toContain("/telecom-logos/rogers-logo.jpg");
    expect(html).toContain("tel:+16473001270");
    expect(text).toContain("Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.");
    expect(text).toContain("647-300-1270");
    expect(canEmailQuote({ ...d, isPreview: false, previewReason: null }).ok).toBe(true);
    const pdf = await renderQuotePdf(d);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  }, 30000);
  it("preview and sent quote come from the same builders and the same inputs", () => {
    const src = readFileSync("src/components/telecom/QuoteBuilder.tsx", "utf8");
    expect(src).toMatch(/buildQuoteDocument\(/);
    expect(src).toMatch(/buildQuoteEmailHtml\(doc/);
    const again = doc("SK", ["rogers-w-300-3y-bundle", "rogers-w-300-5y-solo"]);
    expect(buildQuoteEmailHtml(again, "Agent", { siteUrl: "https://x.test" })).toBe(buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://x.test" }));
  });
  it("the builder lets agents choose province, speed, contract length and internet-only/bundled", () => {
    const src = readFileSync("src/components/telecom/QuoteBuilder.tsx", "utf8");
    expect(src).toMatch(/data-rogers-west-options/);
    expect(src).toMatch(/\{y\}-year/);
    expect(src).toMatch(/Internet only/);
    expect(src).toMatch(/ROGERS_BUNDLE_NOTICE/);
  });
  it("Rogers availability checker link is the existing nationwide one", () => {
    expect(readFileSync("src/lib/telecom/config.ts", "utf8")).toMatch(/rogers: "https:\/\/www\.rogers\.com\/business\/internet-services\/internet"/);
  });
});

describe("Rogers Mobility is nationwide (SK and MB included)", () => {
  const MOBILE: [string, number][] = [["rogers-mobile-40", 4000], ["rogers-mobile-55", 5500], ["rogers-mobile-65", 6500]];
  for (const prov of ["ON", "AB", "BC", "SK", "MB"] as const) {
    it(`${prov}: standalone mobility quotes use existing prices, tax and no contract term`, () => {
      for (const [planId, cents] of MOBILE) {
        const q = buildQuote({ province: prov, mode: "rogers", asOf: AS_OF, selections: { rogers: { mobileLines: [{ planId, qty: 1 }] } } }, MOCK_CATALOGUE).quotes[0];
        expect(q.errors, `${prov} ${planId}`).toEqual([]);
        expect(q.subtotalCents).toBe(cents);
        expect(q.termMonths ?? null).toBeNull();
        const tax = prov === "ON" ? 1300 : (TAX[prov] ?? []).reduce((a, t) => a + t.bps, 0);
        expect(q.monthlyTotalCents).toBe(cents + Math.round((cents * tax) / 10000));
      }
    });
  }
  for (const prov of ["SK", "MB"] as const) {
    it(`${prov}: bundled internet plus cellphone, modem/installation benefit shown (confirmed by user)`, () => {
      const input = { province: prov, mode: "rogers" as const, asOf: AS_OF, selections: { rogers: { internetId: "rogers-w-300-3y-bundle", mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }], layout: "combined" as const } } };
      const q = buildQuote(input, MOCK_CATALOGUE).quotes[0];
      expect(q.errors).toEqual([]);
      expect(q.lines.map((l) => [l.kind, l.totalCents])).toEqual([["internet", 7000], ["mobility", 5500]]);
      expect(q.discounts).toEqual([]);
      const d = buildQuoteDocument({ ref: "WQ-T", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS, input });
      expect(d.providers[0].benefits?.items.map((i) => i.label)).toEqual(["Modem included", "Professional installation"]);
      const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
      const text = buildQuoteEmailText(d, "A").body;
      for (const out of [html, text]) { expect(out).toMatch(/Modem included/); expect(out).toMatch(/Professional installation/); }
    });
  }
  it("standalone mobility quote carries no 36-month text; Ontario internet keeps its modem/installation block", () => {
    const d = buildQuoteDocument({ ref: "WQ-T", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS, input: { province: "SK", mode: "rogers", asOf: AS_OF, selections: { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }] } } } });
    expect(buildQuoteEmailText(d, "A").body).not.toMatch(/36 months/);
    const on = buildQuoteDocument({ ref: "WQ-T", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS, input: { province: "ON", mode: "rogers", asOf: AS_OF, selections: { rogers: { internetIds: ["rogers-1500-fttb"], layout: "separate" } } } });
    expect(on.providers[0].benefits?.items).toHaveLength(2);
  });
});
