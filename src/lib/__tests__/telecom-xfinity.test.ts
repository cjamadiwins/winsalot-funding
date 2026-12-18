import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROGERS_XFINITY_LOGO_ASPECT, ROGERS_XFINITY_LOGO_ASSET, TELECOM_LOGO_ASSETS } from "@/lib/telecom/config";
import { renderQuotePdf } from "@/lib/telecom/quote-pdf";
import { itemsFor, MOCK_CATALOGUE, xfinityId } from "@/lib/telecom/catalogue";
import { buildQuote, pruneSelectionsForProvince, type QuoteInput } from "@/lib/telecom/quote-engine";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote, quoteEmailSubject, validateCustomer } from "@/lib/telecom/quote-document";
import { DEFAULT_PROMOTIONS } from "@/lib/telecom/promotions";
import { parseQuoteBody } from "@/lib/telecom/quote-request";
import { buildPartnerEmailText, validateSubmission } from "@/lib/telecom/submission";

// Independent copy of the supplied price list: [cross-sell, without cross-sell] dollars.
const NET = { 500: [55, 65], 1000: [65, 75], 2000: [75, 85] } as const;
const TV = {
  500: { essentials: [95, 105], add10: [105, 115], plus: [120, 130], ultimate: [150, 160] },
  1000: { essentials: [105, 115], add10: [115, 125], plus: [130, 140], ultimate: [160, 170] },
  2000: { essentials: [115, 125], add10: [125, 135], plus: [140, 150], ultimate: [170, 180] },
} as const;
const TAX = { AB: [["GST", 5]], BC: [["GST", 5], ["PST", 7]] } as const;
const speeds = [500, 1000, 2000] as const;
const tvs = ["essentials", "add10", "plus", "ultimate"] as const;

function q(province: "AB" | "BC" | "ON", id: string, cross = false, confirmed = false, over: Partial<QuoteInput> = {}) {
  const input: QuoteInput = { province, mode: "rogers", selections: { rogers: { internetId: id } }, asOf: "2026-12-18", addressType: "residential", xfinityCrossSell: cross, xfinityCrossSellConfirmed: confirmed, ...over };
  return buildQuote(input, MOCK_CATALOGUE);
}
const customer = { businessName: "", contactName: "Pat Doe", email: "pat@example.com", phone: "4165551234", serviceAddress: "1 Main St", city: "Calgary" };
const doc = (province: "AB" | "BC", id: string, cross = false, confirmed = false) =>
  buildQuoteDocument({ ref: "WQ-2026-000001", issuedOn: "2026-12-18", validityDays: 30, customer, input: { province, mode: "rogers", selections: { rogers: { internetId: id } }, asOf: "2026-12-18", addressType: "residential", xfinityCrossSell: cross, xfinityCrossSellConfirmed: confirmed }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS });

describe("Rogers Xfinity Residential pricing", () => {
  const cases: { id: string; prices: readonly [number, number] }[] = [
    ...speeds.map((s) => ({ id: xfinityId(s, null), prices: NET[s] })),
    ...speeds.flatMap((s) => tvs.map((t) => ({ id: xfinityId(s, t), prices: TV[s][t] }))),
  ];
  it("has exactly the 15 packages", () => {
    expect(cases).toHaveLength(15);
    expect(MOCK_CATALOGUE.items.filter((i) => i.line === "xfinity")).toHaveLength(15);
  });
  for (const province of ["AB", "BC"] as const) {
    for (const c of cases) {
      it(`${province} ${c.id}: with and without cross-sell`, () => {
        const [cross, without] = c.prices;
        for (const useCross of [false, true]) {
          const r = q(province, c.id, useCross, useCross);
          expect(r.issuable).toBe(true);
          const p = r.quotes[0];
          expect(p.errors).toEqual([]);
          const base = (useCross ? cross : without) * 100;
          expect(p.subtotalCents).toBe(base);
          const taxRate = TAX[province].reduce((a, [, n]) => a + n, 0);
          expect(p.taxCents).toBe(Math.round((base * taxRate) / 100));
          expect(p.monthlyTotalCents).toBe(base + p.taxCents);
          // $29.99 shipping is a separate one-time line, taxed, never in the monthly price.
          expect(p.oneTimeLines.map((l) => [l.label, l.cents])).toContainEqual(["One-time shipping fee", 2999]);
          expect(p.oneTimeTotalCents).toBe(2999 + Math.round((2999 * taxRate) / 100));
          expect(p.termMonths).toBeNull();
          expect(p.credits.filter((x) => x.applied)).toEqual([]);
        }
      });
    }
  }
  it("applies cross-sell only when eligibility is confirmed", () => {
    const id = xfinityId(1000, "plus");
    const unconfirmed = q("AB", id, true, false);
    expect(unconfirmed.quotes[0].subtotalCents).toBe(14000);
    expect(unconfirmed.quotes[0].warnings.join(" ")).toMatch(/not applied/i);
    const d = doc("AB", id, true, false);
    expect(canEmailQuote(d).ok).toBe(false);
    expect(canEmailQuote(doc("AB", id, true, true)).ok).toBe(true);
    expect(q("AB", id, true, true).quotes[0].discounts.map((x) => x.label)).toContain("Rogers cross-sell discount");
  });
  it("is restricted to AB and BC, residential, Rogers only", () => {
    expect(q("ON", xfinityId(500, null)).issuable).toBe(false);
    expect(q("ON", xfinityId(500, null)).notice).toMatch(/Alberta and British Columbia/);
    expect(buildQuote({ province: "AB", mode: "bell", selections: {}, asOf: "2026-12-18", addressType: "residential" }, MOCK_CATALOGUE).issuable).toBe(false);
    // Xfinity at a commercial address, or a business plan at a residential address, is an error.
    const commercial = buildQuote({ province: "AB", mode: "rogers", selections: { rogers: { internetId: xfinityId(500, null) } }, asOf: "2026-12-18" }, MOCK_CATALOGUE);
    expect(commercial.quotes[0]?.errors.length ?? 1).toBeGreaterThan(0);
    const biz = itemsFor(MOCK_CATALOGUE, "rogers", "internet", "AB", "2026-12-18", "commercial");
    expect(biz.some((i) => i.line === "xfinity")).toBe(false);
    const resi = itemsFor(MOCK_CATALOGUE, "rogers", "internet", "BC", "2026-12-18", "residential");
    expect(resi).toHaveLength(15);
    expect(itemsFor(MOCK_CATALOGUE, "rogers", "internet", "ON", "2026-12-18", "residential")).toHaveLength(0);
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "AB", "2026-12-18", "residential")).toHaveLength(0);
    const badBiz = buildQuote({ province: "AB", mode: "rogers", selections: { rogers: { internetId: biz[0].id } }, asOf: "2026-12-18", addressType: "residential" }, MOCK_CATALOGUE);
    expect(badBiz.quotes[0]?.errors.length ?? 1).toBeGreaterThan(0);
    expect(Object.keys(pruneSelectionsForProvince({ rogers: { internetId: biz[0].id } }, MOCK_CATALOGUE, "AB", "2026-12-18", "residential"))).toBeDefined();
  });
});

describe("Rogers Xfinity Residential documents", () => {
  const id = xfinityId(500, "essentials");
  it("quote, PDF data, email and text agree and carry the right branding", () => {
    const d = doc("BC", id, true, true);
    const p = d.providers[0];
    expect(p.providerName).toBe("Rogers Xfinity Residential Internet");
    expect(p.residentialNotice).toBeTruthy();
    expect(p.benefits).toBeUndefined(); // no modem / installation business offer
    expect(p.credits.filter((c) => c.applied)).toEqual([]);
    expect(JSON.stringify(p)).not.toMatch(/\$600|36-month|36 month/i);
    expect(p.oneTime?.rows.map((r) => r.label)).toContain("One-time shipping fee");
    const text = buildQuoteEmailText(d, "Agent").body;
    const html = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://example.com" });
    for (const out of [text, html]) {
      expect(out).toMatch(/Rogers Xfinity Residential/);
      expect(out).toMatch(/Winsalot Corp\./);
      expect(out).toMatch(/647-300-1270/);
      expect(out).toMatch(/shipping/i);
      expect(out).not.toMatch(/\$600|36-month/i);
    }
    expect(quoteEmailSubject(d)).toBe("Your Rogers Xfinity Residential Internet Quotation WQ-2026-000001");
  });
  it("business name is optional for residential only", () => {
    expect(validateCustomer(customer, true)).toEqual([]);
    expect(validateCustomer(customer, false).join(" ")).toMatch(/business/i);
  });
  it("business quotes are unchanged", () => {
    const biz = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { internetId: itemsFor(MOCK_CATALOGUE, "rogers", "internet", "ON", "2026-12-18")[0].id } }, asOf: "2026-12-18" }, MOCK_CATALOGUE);
    expect(biz.quotes[0].oneTimeLines.some((l) => /shipping/i.test(l.label))).toBe(false);
    expect(biz.quotes[0].termMonths).toBe(36);
  });
});

describe("Rogers Xfinity Residential request parsing and referral", () => {
  it("parses residential flags", () => {
    const r = parseQuoteBody({ province: "AB", mode: "rogers", selections: { rogers: { internetId: xfinityId(500, null) } }, addressType: "residential", xfinityCrossSell: true, xfinityCrossSellConfirmed: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.input).toMatchObject({ addressType: "residential", xfinityCrossSell: true, xfinityCrossSellConfirmed: true });
    const c = parseQuoteBody({ province: "AB", mode: "rogers", selections: {} });
    if (c.ok) expect(c.value.input.addressType).toBeUndefined();
  });
  it("referral email is labelled Rogers Xfinity Residential and never shows commission", () => {
    const draft = { provider: "rogers" as const, businessName: "", contactName: "Pat Doe", phone: "4165551234", email: "pat@example.com", serviceAddress: "1 Main St", province: "AB", quoteRef: "WQ-1", quotePdfAttached: true, consentGiven: true, consentRecordedAt: "2026-12-18", residential: true };
    expect(validateSubmission(draft)).toEqual([]);
    expect(validateSubmission({ ...draft, residential: false }).join(" ")).toMatch(/Business name/);
    const m = buildPartnerEmailText({ partnerName: "Partner", draft, quoteRef: "WQ-1", submissionRef: "R-1", sentByName: "Agent" });
    expect(m.subject).toMatch(/\[ROGERS XFINITY\].*Rogers Xfinity Residential Internet/);
    expect(m.body).toMatch(/PROVIDER: ROGERS XFINITY RESIDENTIAL INTERNET/);
    expect(m.body).toMatch(/Service address type: Residential/);
    expect(m.body).not.toMatch(/commission/i);
  });
});

describe("Rogers Xfinity logo", () => {
  const jpegSize = (b: Buffer) => { let i = 2; while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m === 0xc0 || m === 0xc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + b.readUInt16BE(i + 2); } throw new Error("no SOF"); };
  it("is present and its recorded proportions match the file (not stretched)", () => {
    expect(existsSync(`public${ROGERS_XFINITY_LOGO_ASSET}`)).toBe(true);
    const { w, h } = jpegSize(readFileSync(`public${ROGERS_XFINITY_LOGO_ASSET}`));
    expect(w / h).toBeCloseTo(ROGERS_XFINITY_LOGO_ASPECT, 2);
  });
  for (const province of ["AB", "BC"] as const) {
    it(`${province} residential quote uses the Xfinity logo in the email and PDF`, async () => {
      const d = doc(province, xfinityId(500, "essentials"), true, true);
      expect(d.providers[0].brand).toBe("xfinity");
      const html = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://example.com" });
      expect(html).toContain("https://example.com/telecom-logos/rogers-xfinity-logo.jpg");
      expect(html).not.toContain(TELECOM_LOGO_ASSETS.rogers!);
      expect(html).toContain("Rogers Xfinity Residential Internet");
      const pdf = await renderQuotePdf(d);
      expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
      expect((pdf.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThanOrEqual(2);
    });
  }
  it("business Rogers quotes keep the standard Rogers logo", () => {
    const id = itemsFor(MOCK_CATALOGUE, "rogers", "internet", "ON", "2026-12-18")[0].id;
    const d = buildQuoteDocument({ ref: "WQ-1", issuedOn: "2026-12-18", validityDays: 30, customer: { ...customer, businessName: "Acme" }, input: { province: "ON", mode: "rogers", selections: { rogers: { internetId: id } }, asOf: "2026-12-18" }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS });
    expect(d.providers[0].brand).toBeUndefined();
    const html = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://example.com" });
    expect(html).toContain(TELECOM_LOGO_ASSETS.rogers!);
    expect(html).not.toContain("xfinity-logo");
  });
});
