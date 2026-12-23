import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { itemsFor, MOCK_CATALOGUE, providerAvailableIn } from "../telecom/catalogue";
import {
  DEFAULT_PARTNER_SETTINGS, resolvePartnerRecipient,
} from "../telecom/partner";
import { PARTNER_COMMISSION_DEFAULTS } from "../telecom/partner-commission";
import {
  TELECOM_LOGO_ASPECT, TELECOM_LOGO_ASSETS, TELECOM_PROVIDERS, TELECOM_PHONE_DISPLAY, TELECOM_TELUS_BUSINESS_URL, TELECOM_TELUS_WIRELESS_URL,
} from "../telecom/config";
import { buildQuote } from "../telecom/quote-engine";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote, quoteEmailSubject } from "../telecom/quote-document";
import { parseQuoteBody } from "../telecom/quote-request";
import { renderQuotePdf } from "../telecom/quote-pdf";

const AS_OF = "2026-12-17";
const customer = { businessName: "Test Co", contactName: "Pat", email: "p@test.invalid", phone: "", serviceAddress: "1 Test St", city: "Calgary" };
function telusDoc(province: "AB" | "BC" | "ON", ids: string[], confirmed = false) {
  return buildQuoteDocument({
    ref: "WQ-TEST", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, telusBusinessConfirmed: confirmed,
    input: { province, mode: "telus", asOf: AS_OF, selections: { telus: { internetIds: ids, layout: "separate" } }, currentMonthlyBillCents: null },
  });
}

describe("TELUS catalogue", () => {
  it("offers exactly the three supplied plans, in AB and BC only", () => {
    for (const prov of ["AB", "BC"] as const) {
      const items = itemsFor(MOCK_CATALOGUE, "telus", "internet", prov, AS_OF);
      expect(items.map((i) => [i.name, i.monthlyCents, i.regularMonthlyCents, i.speedText])).toEqual([
        ["TELUS Internet 50", 6000, 9500, "50 Mbps download / 10 Mbps upload"],
        ["Wireless Home Internet 50", 6500, 7000, "Up to 50 Mbps download / up to 20 Mbps upload"],
        ["Wireless Home Internet 100", 6500, 7500, "Up to 100 Mbps download / up to 20 Mbps upload"],
      ]);
    }
    expect(providerAvailableIn(MOCK_CATALOGUE, "telus", "ON", AS_OF)).toBe(false);
    expect(buildQuote({ province: "ON", mode: "telus", asOf: AS_OF, selections: { telus: { internetIds: ["telus-internet-50"] } } }, MOCK_CATALOGUE).quotes[0].errors.join()).toMatch(/not available in ON/);
  });
  it("carries no credit, contract term or installation fee, and is flagged residential", () => {
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.provider === "telus")) {
      expect(i.signupCreditCents).toBeNull();
      expect(i.installFeeCents).toBeNull();
      expect(i.termMonths).toBeNull();
      expect(i.termConfirmed).toBe(false);
      expect(i.eligibility).toBe("residential");
      expect(i.features?.map((f) => f.text)).toEqual(["Unlimited data for the first two years", "Pre-authorized payment discounts"]);
    }
  });
  it("applies existing province tax logic (AB GST 5%, BC GST+PST 12%)", () => {
    const ab = buildQuote({ province: "AB", mode: "telus", asOf: AS_OF, selections: { telus: { internetId: "telus-internet-50" } } }, MOCK_CATALOGUE).quotes[0];
    expect(ab.subtotalCents).toBe(6000);
    expect(ab.taxCents).toBe(300);
    expect(ab.monthlyTotalCents).toBe(6300);
    expect(ab.termMonths).toBeNull();
    expect(ab.oneTimeTotalCents).toBe(0);
    expect(ab.credits).toEqual([]);
    const bc = buildQuote({ province: "BC", mode: "telus", asOf: AS_OF, selections: { telus: { internetId: "telus-wireless-100" } } }, MOCK_CATALOGUE).quotes[0];
    expect(bc.taxes.map((t) => [t.name, t.cents])).toEqual([["GST", 325], ["PST", 455]]);
    expect(bc.monthlyTotalCents).toBe(7280);
  });
  it("is never part of a Bell/Rogers side-by-side quote", () => {
    const r = buildQuote({ province: "AB", mode: "compare", asOf: AS_OF, selections: { bell: { internetId: "bell-abbc-1500" }, telus: { internetId: "telus-internet-50" } } }, MOCK_CATALOGUE);
    expect(r.quotes.every((q) => q.provider !== "telus")).toBe(true);
  });
});

describe("TELUS branding", () => {
  it("uses the uploaded logo (a real JPEG with its recorded proportions) and purple/green", () => {
    expect(TELECOM_LOGO_ASSETS.telus).toBe("/telecom-logos/telus-logo.jpg");
    const buf = readFileSync(join("public", TELECOM_LOGO_ASSETS.telus!));
    expect(buf.subarray(0, 2).toString("hex")).toBe("ffd8");
    let i = 2, w = 0, h = 0;
    while (i < buf.length) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m === 0xc0 || m === 0xc2) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break; } i += 2 + buf.readUInt16BE(i + 2); }
    expect(w / h).toBeCloseTo(TELECOM_LOGO_ASPECT.telus, 2);
    expect(existsSync("public/telecom-logos/telus-logo-source.jpg")).toBe(true);
    expect(TELECOM_PROVIDERS.telus.accent).toBe("#4B286D");
    expect(TELECOM_PROVIDERS.telus.accentSoft).not.toBe("#000000");
  });
  it("is configured separately and Bell/Rogers branding is untouched", () => {
    expect(TELECOM_PROVIDERS.bell.accent).toBe("#00549A");
    expect(TELECOM_PROVIDERS.rogers.accent).toBe("#DA291C");
    expect(TELECOM_LOGO_ASSETS.bell).toBe("/telecom-logos/bell-logo.jpg");
    expect(TELECOM_LOGO_ASSETS.rogers).toBe("/telecom-logos/rogers-logo.jpg");
  });
});

describe("TELUS quote document, email and PDF", () => {
  const doc = telusDoc("AB", ["telus-internet-50", "telus-wireless-50", "telus-wireless-100"]);
  it("shows plan facts, Winsalot branding + phone, and no partner/dealer claims", () => {
    expect(doc.providers).toHaveLength(3);
    const p = doc.providers[0];
    expect(p.providerName).toBe("TELUS Internet");
    expect(p.accent).toBe("#4B286D");
    expect(p.internetRows.map((r) => r.label)).toEqual(["Internet speed", "Monthly cost (before tax)", "Regular price (before tax)"]);
    expect(p.benefits).toBeUndefined();
    expect(p.billCredits).toBeUndefined();
    expect(p.term).toBe("");
    expect(p.planDetails?.[0].features.map((f) => f.text)).toContain("Unlimited data for the first two years");
    expect(p.notes.join(" ")).toMatch(/residential plan/i);
    expect(doc.brandLines).toEqual(["Winsalot Corp.", TELECOM_PHONE_DISPLAY, "Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner."]);
    const text = buildQuoteEmailText(doc, "Agent").body;
    const html = buildQuoteEmailHtml(doc, "Agent", { siteUrl: "https://x.test" });
    // The shared footer names the partner and all three providers; no promotion or term wording leaks in.
    for (const out of [text, html]) expect(out).toContain("Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.");
    for (const out of [text, html]) expect(out.replace(doc.dealerNotice, "").replace("Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.", "")).not.toMatch(/Bell|Rogers|credit|36-month/i);
    expect(text).toContain("647-300-1270");
    expect(html).toContain("tel:+16473001270");
    expect(html).toContain("https://x.test/telecom-logos/telus-logo.jpg");
    expect(html).toContain("#4B286D");
    expect(html).toContain("#66CC00");
    expect(html).toMatch(/max-width:100%/);
    expect(doc.dealerNotice).toMatch(/not presented as an authorized TELUS dealer or reseller/);
    expect(quoteEmailSubject(doc)).toBe("Your TELUS Business Quotation WQ-TEST");
  });
  it("cannot be emailed until business eligibility/authorization is confirmed", () => {
    expect(canEmailQuote(doc).reasons.join(" ")).toMatch(/TELUS quotations require confirmation/);
    expect(canEmailQuote(telusDoc("AB", ["telus-internet-50"], true)).ok).toBe(true);
    // Bell quotes are not gated
    const bell = buildQuoteDocument({ ref: "WQ-B", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, input: { province: "ON", mode: "bell", asOf: AS_OF, selections: { bell: { internetId: "bell-on-100" } } } });
    expect(canEmailQuote(bell).ok).toBe(true);
  });
  it("Bell quotes carry the same shared footer and keep their own branding", () => {
    const bell = buildQuoteDocument({ ref: "WQ-B", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, input: { province: "ON", mode: "bell", asOf: AS_OF, selections: { bell: { internetId: "bell-on-100" } } } });
    expect(bell.brandLines?.[2]).toBe("Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.");
    expect(bell.providers[0].benefits).toBeDefined();
    expect(bell.dealerNotice).toMatch(/Bell or Rogers dealer/);
  });
  it("renders a PDF with the TELUS and Winsalot logos embedded", async () => {
    const pdf = await renderQuotePdf(telusDoc("BC", ["telus-internet-50"], true));
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect((pdf.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it("request parser accepts telus mode and the confirmation flag", () => {
    const r = parseQuoteBody({ province: "AB", mode: "telus", customer, selections: { telus: { internetIds: ["telus-internet-50"] } }, telusBusinessConfirmed: true });
    expect(r.ok && r.value.telusBusinessConfirmed && r.value.input.mode === "telus" && r.value.input.selections.telus?.internetIds).toEqual(["telus-internet-50"]);
    const n = parseQuoteBody({ province: "AB", mode: "telus", customer, selections: {} });
    expect(n.ok && n.value.telusBusinessConfirmed).toBe(false);
  });
});

describe("TELUS partner, commission and availability controls", () => {
  it("has no partner recipient and no commission structure configured", () => {
    expect(resolvePartnerRecipient(DEFAULT_PARTNER_SETTINGS, "telus")).toBeNull();
    expect(PARTNER_COMMISSION_DEFAULTS.telus).toBeNull();
  });
  it("availability links are internal only and never in customer-facing libs", () => {
    expect(TELECOM_TELUS_BUSINESS_URL).toBe("https://www.telus.com/en/business/small/internet/business-internet-plans");
    expect(TELECOM_TELUS_WIRELESS_URL).toBe("https://www.telus.com/WirelessHomeInternet");
    for (const f of ["quote-document.ts", "quote-pdf.tsx", "order.ts"]) {
      expect(readFileSync(join("src/lib/telecom", f), "utf8")).not.toMatch(/TELECOM_TELUS_(BUSINESS|WIRELESS|FIBRE)/);
    }
  });
});
