import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { itemsFor, MOCK_CATALOGUE, providerAvailableIn, quotableProvinces, quotableProvincesFor, TELUS_MOBILITY_IDS, TELUS_MOBILITY_PROVINCES, TELUS_MOBILITY_QUEBEC_NOTICE, type ProvinceCode } from "../telecom/catalogue";
import { TELECOM_LOGO_ASSETS, TELECOM_PROVIDERS } from "../telecom/config";
import { QUOTE_FOOTER_LINES } from "../telecom/quote-footer";
import { buildQuote, type TelusMobilitySelection } from "../telecom/quote-engine";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote, quoteEmailSubject } from "../telecom/quote-document";
import { parseQuoteBody } from "../telecom/quote-request";
import { renderQuotePdf } from "../telecom/quote-pdf";

const AS_OF = "2026-12-23";
const customer = { businessName: "Test Co", contactName: "Pat", email: "p@test.invalid", phone: "", serviceAddress: "1 Test St", city: "Halifax" };
const quote = (province: ProvinceCode, tm: TelusMobilitySelection) =>
  buildQuote({ province, mode: "telusmobility", asOf: AS_OF, selections: { telusmobility: { telusMobility: tm } } }, MOCK_CATALOGUE);
const first = (province: ProvinceCode, tm: TelusMobilitySelection) => quote(province, tm).quotes[0];
const ID = TELUS_MOBILITY_IDS;

describe("TELUS Mobility catalogue", () => {
  it("has exactly the supplied prices and uses its own provider, separate from TELUS Internet", () => {
    const items = MOCK_CATALOGUE.items.filter((i) => i.provider === "telusmobility");
    expect(items.map((i) => [i.id, i.kind, i.monthlyCents])).toEqual([
      [ID.byodFirst, "mobility", 4000], [ID.byodAdditional, "mobility", 3500], [ID.deviceFirst, "mobility", 5500],
      [ID.deviceAdditional, "mobility", 5000], [ID.iphone17, "device", 1500], [ID.pixel11, "device", 0],
    ]);
    expect(items.find((i) => i.id === ID.byodFirst)?.features?.[0].text).toMatch(/160 GB.*Canada and the USA/);
    expect(items.find((i) => i.id === ID.byodAdditional)?.features?.[0].text).toMatch(/120 GB.*Canada-wide/);
    // TELUS Internet is unchanged.
    expect(itemsFor(MOCK_CATALOGUE, "telus", "internet", "AB", AS_OF).map((i) => i.id)).toEqual(["telus-internet-50", "telus-wireless-50", "telus-wireless-100"]);
    expect(providerAvailableIn(MOCK_CATALOGUE, "telus", "NS", AS_OF)).toBe(false);
  });
  it("carries no term, credit or install fee (nothing from Bell or Rogers applies)", () => {
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.provider === "telusmobility")) {
      expect([i.termMonths, i.signupCreditCents, i.installFeeCents]).toEqual([null, null, null]);
    }
    const q = first("ON", { plan: "byod", lines: 3 });
    expect([q.termMonths, q.credits, q.discounts, q.oneTimeTotalCents]).toEqual([null, [], [], 0]);
  });
  it("is offered in every province and territory, including Quebec (exempt from the standby gate for TELUS Mobility only)", () => {
    expect(TELUS_MOBILITY_PROVINCES).toHaveLength(13);
    for (const p of TELUS_MOBILITY_PROVINCES) expect(providerAvailableIn(MOCK_CATALOGUE, "telusmobility", p, AS_OF)).toBe(true);
    const qc = quote("QC", { plan: "byod", lines: 2 });
    const q = qc.quotes[0];
    expect(q.errors).toEqual([]);
    expect(q.taxes.map((t) => [t.name, t.cents])).toEqual([["GST", 375], ["QST", 748]]); // 5% and 9.975% of $75.00
    expect(q.monthlyTotalCents).toBe(7500 + 375 + 748);
    expect(q.warnings).toContain(TELUS_MOBILITY_QUEBEC_NOTICE);
    expect(qc.issuable).toBe(true);
  });
  it("Quebec stays closed for Bell, Rogers, TELUS Internet and side-by-side quotes", () => {
    const base = { province: "QC" as const, asOf: AS_OF };
    expect(buildQuote({ ...base, mode: "bell", selections: { bell: { internetId: "bell-qc-1000" } } }, MOCK_CATALOGUE).quotes).toEqual([]);
    expect(buildQuote({ ...base, mode: "rogers", selections: { rogers: { internetId: "rogers-1500-fttb" } } }, MOCK_CATALOGUE).quotes).toEqual([]);
    expect(buildQuote({ ...base, mode: "telus", selections: { telus: { internetId: "telus-internet-50" } } }, MOCK_CATALOGUE).quotes).toEqual([]);
    expect(buildQuote({ ...base, mode: "compare", selections: { bell: { internetId: "bell-qc-1000" } } }, MOCK_CATALOGUE).issuable).toBe(false);
    expect(quotableProvinces(MOCK_CATALOGUE)).not.toContain("QC");
    expect(MOCK_CATALOGUE.taxRates.find((t) => t.province === "QC")?.confirmed).toBe(false);
    expect(quotableProvincesFor(MOCK_CATALOGUE, "telusmobility")).toContain("QC");
    expect(quotableProvincesFor(MOCK_CATALOGUE, "bell")).not.toContain("QC");
  });
});

describe("TELUS Mobility pricing", () => {
  it("BYOD: first line $40, additional lines $35", () => {
    const one = first("ON", { plan: "byod", lines: 1 });
    expect([one.subtotalCents, one.taxCents, one.monthlyTotalCents]).toEqual([4000, 520, 4520]);
    const three = first("ON", { plan: "byod", lines: 3 });
    expect(three.lines.map((l) => [l.itemId, l.qty, l.totalCents])).toEqual([[ID.byodFirst, 1, 4000], [ID.byodAdditional, 2, 7000]]);
    expect(three.subtotalCents).toBe(11000);
    expect(three.monthlyTotalCents).toBe(11000 + 1430);
  });
  it("Device Plan: first line $55, second line $50, plus devices (iPhone 17 $15, Pixel 11 $0)", () => {
    const q = first("AB", { plan: "device", lines: 2, devices: [{ deviceId: ID.iphone17, qty: 1 }, { deviceId: ID.pixel11, qty: 1 }] });
    expect(q.errors).toEqual([]);
    expect(q.lines.map((l) => [l.itemId, l.qty, l.totalCents])).toEqual([[ID.deviceFirst, 1, 5500], [ID.deviceAdditional, 1, 5000], [ID.iphone17, 1, 1500], [ID.pixel11, 1, 0]]);
    expect([q.subtotalCents, q.taxCents, q.monthlyTotalCents]).toEqual([12000, 600, 12600]);
  });
  it("requires one device per line on a Device Plan, and no devices on BYOD", () => {
    expect(first("ON", { plan: "device", lines: 2, devices: [{ deviceId: ID.iphone17, qty: 1 }] }).errors.join()).toMatch(/one device for each line/);
    expect(first("ON", { plan: "device", lines: 1, devices: [] }).errors.length).toBeGreaterThan(0);
    expect(first("ON", { plan: "byod", lines: 1, devices: [{ deviceId: ID.iphone17, qty: 1 }] }).errors.join()).toMatch(/Device Plans only/);
    expect(first("ON", { plan: "device", lines: 1, devices: [{ deviceId: ID.byodFirst, qty: 1 }] }).errors.length).toBeGreaterThan(0);
  });
  it("limits Device Plans to two lines; BYOD is unaffected", () => {
    const dev = (n: number) => first("ON", { plan: "device", lines: n, devices: [{ deviceId: ID.pixel11, qty: n }] });
    expect(dev(2).errors).toEqual([]);
    expect(dev(2).subtotalCents).toBe(5500 + 5000);
    expect(dev(3).errors.join()).toMatch(/limited to 2 lines/);
    expect(dev(3).lines).toEqual([]);
    expect(first("ON", { plan: "byod", lines: 5 }).errors).toEqual([]);
  });
  it("rejects bad line counts", () => {
    for (const lines of [0, -1, 1.5, 21]) expect(first("ON", { plan: "byod", lines }).errors.length).toBeGreaterThan(0);
    expect(first("ON", { plan: "byod", lines: 20 }).errors).toEqual([]);
  });
  it("applies the correct provincial tax in every open province and territory", () => {
    const expectTax: Record<string, [string, number][]> = {
      ON: [["HST", 1300]], AB: [["GST", 500]], BC: [["GST", 500], ["PST", 700]], SK: [["GST", 500], ["PST", 600]], MB: [["GST", 500], ["RST", 700]],
      NB: [["HST", 1500]], NL: [["HST", 1500]], NS: [["HST", 1400]], PE: [["HST", 1500]], YT: [["GST", 500]], NT: [["GST", 500]], NU: [["GST", 500]],
    };
    for (const [prov, comps] of Object.entries(expectTax)) {
      const r = quote(prov as ProvinceCode, { plan: "byod", lines: 2 }); // $75.00 before tax
      const q = r.quotes[0];
      expect(q.errors, prov).toEqual([]);
      expect(q.taxes.map((t) => [t.name, t.cents]), prov).toEqual(comps.map(([n, bps]) => [n, Math.round((7500 * bps) / 10000)]));
      expect(q.monthlyTotalCents, prov).toBe(7500 + q.taxes.reduce((s, t) => s + t.cents, 0));
      expect(r.issuable, prov).toBe(true);
    }
  });
  it("is unaffected by Bell/Rogers promotions: no credits, discounts or bundle rules", () => {
    const q = first("ON", { plan: "device", lines: 1, devices: [{ deviceId: ID.pixel11, qty: 1 }] });
    expect([q.credits, q.discounts, q.oneTimeLines, q.warnings]).toEqual([[], [], [], []]);
    expect(q.optionLabel).toBe("Device Plan, 1 line");
  });
});

describe("Bell and Rogers are unchanged", () => {
  it("still quote exactly as before", () => {
    const bell = buildQuote({ province: "ON", mode: "bell", asOf: AS_OF, selections: { bell: { internetId: "bell-on-1000" } } }, MOCK_CATALOGUE).quotes[0];
    expect(bell.errors).toEqual([]);
    expect(bell.termMonths).toBe(36);
    const rogersMobile = buildQuote({ province: "ON", mode: "rogers", asOf: AS_OF, selections: { rogers: { mobileLines: [{ planId: "rogers-mobile-65", qty: 2 }] } } }, MOCK_CATALOGUE).quotes[0];
    expect([rogersMobile.subtotalCents, rogersMobile.monthlyTotalCents]).toEqual([13000, 14690]);
    expect(providerAvailableIn(MOCK_CATALOGUE, "bell", "NS", AS_OF)).toBe(false);
    expect(providerAvailableIn(MOCK_CATALOGUE, "rogers", "NU", AS_OF)).toBe(false);
  });
});

describe("TELUS Mobility quote documents", () => {
  const doc = (province: ProvinceCode, tm: TelusMobilitySelection) =>
    buildQuoteDocument({ ref: "WQ-TEST", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, input: { province, mode: "telusmobility", asOf: AS_OF, selections: { telusmobility: { telusMobility: tm } } } });
  const d = doc("NS", { plan: "device", lines: 2, devices: [{ deviceId: ID.iphone17, qty: 1 }, { deviceId: ID.pixel11, qty: 1 }] });

  it("is issuable and emailable without the TELUS Internet residential gate", () => {
    expect(d.isPreview).toBe(false);
    expect(canEmailQuote(d)).toEqual({ ok: true, reasons: [] });
    expect(d.providers[0].providerName).toBe("TELUS Business Mobility");
    expect(d.providers[0].internetRows).toEqual([{ label: "Plan type", value: "Device Plan" }, { label: "Number of lines", value: "2" }]);
    expect(d.providers[0].subtotal).toBe("$120.00");
    expect(d.providers[0].taxes).toEqual([{ name: "HST", amount: "$16.80" }]);
    expect(d.providers[0].monthlyTotal).toBe("$136.80");
    expect(d.providers[0].term).toBe("");
  });
  it("uses the Winsalot sales-partner footer without Bell/Rogers wording or credits", () => {
    expect(d.brandLines).toEqual(["Winsalot Corp.", "", ...QUOTE_FOOTER_LINES.slice(1)]);
    expect(QUOTE_FOOTER_LINES[1]).toBe("On behalf of Sarsh Solutions");
    expect(QUOTE_FOOTER_LINES[2]).toBe("Bell, Rogers and TELUS Sales Partner");
    const text = buildQuoteEmailText(d, "Alex").body;
    expect(text).toContain("Bell, Rogers and TELUS Sales Partner");
    expect(text.replace(QUOTE_FOOTER_LINES[2], "")).not.toMatch(/Bell|Rogers|credit|36-month/i);
    expect(text).toContain("Apple iPhone 17 x 1: $15.00 per month before tax");
    expect(text).toContain("Google Pixel 11 x 1: $0.00 per month before tax");
    expect(text).toContain("Device Plan");
    expect(text).toContain("160 GB data in Canada and the USA");
    expect(buildQuoteEmailText(d, "Alex").subject).toBe(quoteEmailSubject(d));
    expect(quoteEmailSubject(d)).toBe("Your TELUS Mobility Business Quotation WQ-TEST");
  });
  it("email HTML shows the existing TELUS logo, purple branding and the footer", () => {
    expect(TELECOM_LOGO_ASSETS.telusmobility).toBe(TELECOM_LOGO_ASSETS.telus);
    expect(existsSync(join(process.cwd(), "public", TELECOM_LOGO_ASSETS.telusmobility as string))).toBe(true);
    expect(TELECOM_PROVIDERS.telusmobility.accent).toBe(TELECOM_PROVIDERS.telus.accent);
    const html = buildQuoteEmailHtml(d, "Alex", { siteUrl: "https://example.test" });
    expect(html).toContain('src="https://example.test/telecom-logos/telus-logo.jpg"');
    expect(html).toContain("#4B286D");
    expect(html).toContain("Bell, Rogers and TELUS Sales Partner");
    expect(html).toContain("max-width:100%"); // scales on mobile
    expect(html).toContain("Apple iPhone 17 &times; 1");
    expect(html.replace(QUOTE_FOOTER_LINES[2], "")).not.toMatch(/Bell|Rogers/);
  });
  it("renders a PDF, preview PDF included", async () => {
    const pdf = await renderQuotePdf(d);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const bad = await renderQuotePdf(doc("ON", { plan: "device", lines: 2, devices: [] }));
    expect(bad.subarray(0, 4).toString()).toBe("%PDF");
  });
  it("blocks emailing an incomplete device selection", () => {
    const bad = doc("ON", { plan: "device", lines: 2, devices: [] });
    expect(canEmailQuote(bad).ok).toBe(false);
  });
  it("a BYOD quote carries the BYOD note", () => {
    const b = doc("ON", { plan: "byod", lines: 1 });
    expect(b.providers[0].mobilityNotice).toMatch(/Bring Your Own Device/);
  });
});

describe("TELUS Mobility request parsing", () => {
  it("accepts every province, clamps lines and devices, and keeps the selection", () => {
    const r = parseQuoteBody({ province: "NU", mode: "telusmobility", selections: { telusmobility: { telusMobility: { plan: "device", lines: 2, devices: [{ deviceId: ID.iphone17, qty: 1 }, { deviceId: "x", qty: 999 }] } } } });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.input.selections.telusmobility?.telusMobility).toEqual({ plan: "device", lines: 2, devices: [{ deviceId: ID.iphone17, qty: 1 }] });
    expect(parseQuoteBody({ province: "XX", mode: "telusmobility" }).ok).toBe(false);
    const bad = parseQuoteBody({ province: "ON", mode: "telusmobility", selections: { telusmobility: { telusMobility: { plan: "other", lines: 1 } } } });
    expect(bad.ok && bad.value.input.selections.telusmobility?.telusMobility).toBeFalsy();
  });
});
