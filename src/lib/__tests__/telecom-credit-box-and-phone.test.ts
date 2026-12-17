import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { TELECOM_BRAND_LINES, TELECOM_PHONE_HREF } from "../telecom/config";
import { buildOrderConfirmationHtml, buildOrderConfirmationText } from "../telecom/order";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, BILL_CREDIT_NOT_DEDUCTED_NOTE } from "../telecom/quote-document";
import type { ProviderSelection, QuoteMode } from "../telecom/quote-engine";
import { renderQuotePdf } from "../telecom/quote-pdf";

const ASOF = "2026-12-17";
const cust = { businessName: "Test Co", contactName: "Pat Tester", email: "pat@test.invalid", phone: "", serviceAddress: "1 Test St", city: "Toronto" };
type P = "ON" | "AB" | "BC";
const mk = (province: P, mode: QuoteMode, selections: { bell?: ProviderSelection; rogers?: ProviderSelection }) => ({
  ...buildQuoteDocument({ ref: "WQ-2026-000010", issuedOn: ASOF, validityDays: 30, customer: cust, input: { province, mode, selections, asOf: ASOF }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS }),
  isPreview: false, previewReason: null,
});
const BELL_NET = "CA$350.00 one-time bill credit applied to your second invoice";
const ROGERS_NET = "CA$600.00 one-time bill credit applied to your bill";
const LANDLINE = "CA$150.00 one-time bill credit applied to your second invoice";
const bellNet = (p: P) => (p === "ON" ? [BELL_NET] : []); // the CA$350 Bell credit is Ontario only
const landlineNet = (p: P) => (p === "ON" ? [LANDLINE] : []); // the CA$150 landline credit is not offered in AB/BC
const bellId = (p: P) => (p === "ON" ? "bell-on-1000" : "bell-abbc-1500");
const BOX = (t: string) => new RegExp(`border:2px solid #15803d[^>]*><div style="font-size:14px;font-weight:bold;color:#15803d">${t.replace(/[$.]/g, "\\$&")}</div><div style="font-size:12px;color:#14532d;margin-top:2px">${BILL_CREDIT_NOT_DEDUCTED_NOTE.replace(/[;.]/g, "\\$&")}</div>`);

describe.each(["ON", "AB", "BC"] as P[])("internet credits use the green one-time credit box (%s)", (prov) => {
  it("Bell $350 and Rogers $600: same box, once, before the contract term, never in the monthly price", async () => {
    const d = mk(prov, "compare", { bell: { internetId: bellId(prov) }, rogers: { internetId: prov === "ON" ? "rogers-1500-fttb" : "rogers-w-1500-3y-solo" } });
    const [bell, rogers] = d.providers;
    expect(bell.billCredits ?? []).toEqual(bellNet(prov).map((text) => ({ text, note: BILL_CREDIT_NOT_DEDUCTED_NOTE })));
    expect(rogers.billCredits).toEqual([{ text: ROGERS_NET, note: BILL_CREDIT_NOT_DEDUCTED_NOTE }]);
    for (const p of d.providers) {
      expect(p.internetRows.some((r) => r.label === "Promotional credit")).toBe(false);
      expect(p.promotions).toEqual([]);
      // Western Rogers quotes never promise the unconfirmed modem/installation benefits
      if (p.provider === "rogers" && prov !== "ON") expect(p.benefits).toBeUndefined();
      else expect(p.benefits?.items).toHaveLength(2);
    }
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    if (prov === "ON") expect(html).toMatch(BOX(BELL_NET));
    else expect(html).not.toContain("CA$350");
    expect(html).toMatch(BOX(ROGERS_NET));
    expect(html.split(BELL_NET)).toHaveLength(prov === "ON" ? 2 : 1); // exactly once in Ontario, never in AB/BC
    expect(html.split(ROGERS_NET)).toHaveLength(2);
    // credit box sits after the pricing/features and before the contract term line
    for (const card of html.split('<div style="border:1px solid #e2e8f0').slice(1).filter((c) => c.includes("#ecfdf5;border:2px solid #15803d"))) {
      expect(card.indexOf("Monthly total (after tax)")).toBeLessThan(card.indexOf("#ecfdf5;border:2px solid #15803d"));
      expect(card.indexOf("#ecfdf5;border:2px solid #15803d")).toBeLessThan(card.indexOf("36-month term"));
    }
    const text = buildQuoteEmailText(d, "A").body;
    if (prov === "ON") expect(text).toContain(BELL_NET);
    else expect(text).not.toContain("CA$350");
    expect(text).toContain(ROGERS_NET);
    expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
    // the credit never reduces the monthly price
    const plain = mk(prov, "bell", { bell: { internetId: bellId(prov) } }).providers[0];
    expect(plain.monthlyTotal).toBe(bell.monthlyTotal);
  }, 30000);
  it("combined Bell internet + landline shows both boxes; the landline credit is unchanged", () => {
    const d = mk(prov, "bell", { bell: { internetId: bellId(prov), landlineQty: 1, layout: "combined" } });
    expect(d.providers[0].billCredits?.map((c) => c.text) ?? []).toEqual([...bellNet(prov), ...landlineNet(prov)]);
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    if (prov === "ON") expect(html).toMatch(BOX(LANDLINE));
    else expect(html).not.toContain("CA$150");
    if (prov === "ON") expect(html).toMatch(BOX(BELL_NET));
    else expect(html).not.toContain("CA$350");
  });
  it("separate options: each option carries only its own credit", () => {
    const d = mk(prov, "bell", { bell: { internetIds: [bellId(prov)], landlineQty: 1, layout: "separate" } });
    expect(d.providers.map((p) => (p.billCredits ?? []).map((c) => c.text))).toEqual([bellNet(prov), landlineNet(prov)]);
  });
});

describe("business phone in the signature", () => {
  it("is exactly: company, tagline, Tel, prepared-on-behalf", () => {
    expect([...TELECOM_BRAND_LINES]).toEqual([
      "Winsalot Corp.", "Business Telecommunications Solutions", "Tel: 647-300-1270",
      "Prepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.",
    ]);
    expect(TELECOM_PHONE_HREF).toBe("tel:+16473001270");
  });
  it("quote emails: plain text has the line, HTML has a tap-to-call link; PDF renders", async () => {
    const d = mk("AB", "bell", { bell: { internetId: "bell-abbc-1500" } });
    expect(buildQuoteEmailText(d, "A").body).toContain("Business Telecommunications Solutions\nTel: 647-300-1270\nPrepared on behalf");
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    expect(html).toContain('Tel: <a href="tel:+16473001270"');
    expect(html).toContain(">647-300-1270</a><br>Prepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.");
    expect(html.split("Winsalot Corp.").length).toBeLessThanOrEqual(4);
    expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
  }, 30000);
  it("order acknowledgement: same signature with a clickable number, Winsalot Corp. once in the sign-off", () => {
    const data = { ref: "ORD-2026-000007", provider: "bell" as const, customerName: "Pat Tester", legalBusinessName: "Test Bakery Ltd.", serviceSummary: "Bell Business Internet", serviceAddress: "1 Test St" };
    const t = buildOrderConfirmationText(data).body;
    const h = buildOrderConfirmationHtml(data, { siteUrl: "https://x.test" });
    expect(t).toContain("Best regards,\nWinsalot Corp.\nBusiness Telecommunications Solutions\nTel: 647-300-1270\nPrepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.");
    expect(h).toContain("Best regards,<br>Winsalot Corp.<br>Business Telecommunications Solutions<br>Tel: <a href=\"tel:+16473001270\"");
  });
});

describe("signature never repeats Winsalot Corp.", () => {
  const d = mk("ON", "bell", { bell: { internetId: "bell-on-1000" } });
  it.each(["Winsalot Corp.", "Winsalot Corp", " winsalot corp. "])("sender name %j adds no extra line", (name) => {
    const text = buildQuoteEmailText(d, name).body;
    const html = buildQuoteEmailHtml(d, name, { siteUrl: "https://x.test" });
    expect(text).toContain("proceed.\n\nWinsalot Corp.\nBusiness Telecommunications Solutions\nTel: 647-300-1270\nPrepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.");
    expect(text.match(/Winsalot Corp\./g)).toHaveLength(2); // signature + dealer notice
    expect(html).toContain("<p>Winsalot Corp.<br>Business Telecommunications Solutions<br>Tel: <a href=\"tel:+16473001270\"");
  });
  it("a named agent still signs above the company lines", () => {
    expect(buildQuoteEmailText(d, "Sam Agent").body).toContain("\n\nSam Agent\nWinsalot Corp.\nBusiness Telecommunications Solutions\nTel:");
    expect(buildQuoteEmailHtml(d, "Sam Agent", { siteUrl: "https://x.test" })).toContain("<p>Sam Agent<br>Winsalot Corp.<br>");
  });
});

describe("Bell $350 credit is Ontario only", () => {
  it("Alberta and BC Bell quotes hide the credit; Ontario keeps it; Rogers $600 is unchanged in ON/AB/BC", () => {
    expect(mk("ON", "bell", { bell: { internetId: "bell-on-1000" } }).providers[0].billCredits?.map((c) => c.text)).toEqual([BELL_NET]);
    for (const prov of ["AB", "BC"] as P[]) {
      const b = mk(prov, "bell", { bell: { internetId: "bell-abbc-1500" } }).providers[0];
      expect(b.billCredits ?? []).toEqual([]);
      expect(b.internetRows.map((r) => r.label)).not.toContain("Promotional credit");
      expect(b.subtotal).toBe("$75.00"); // monthly price unchanged
    }
    for (const prov of ["ON", "AB", "BC"] as P[]) {
      expect(mk(prov, "rogers", { rogers: { internetId: prov === "ON" ? "rogers-1500-fttb" : "rogers-w-1500-3y-solo" } }).providers[0].billCredits?.map((c) => c.text)).toEqual([ROGERS_NET]);
    }
  });
});

describe("Bell Landline CA$150 credit is not offered in AB/BC", () => {
  it("is still applied in Ontario; Alberta/BC show no credit box and the $28.71 price is unchanged", () => {
    expect(mk("ON", "bell", { bell: { landlineQty: 1 } }).providers[0].billCredits?.map((c) => c.text)).toEqual([LANDLINE]);
    for (const prov of ["AB", "BC"] as P[]) {
      const l = mk(prov, "bell", { bell: { landlineQty: 1 } }).providers[0];
      expect(l.billCredits ?? []).toEqual([]);
      expect(l.subtotal).toBe("$28.71");
      expect(l.notes.join(" ")).not.toMatch(/credit/i);
    }
  });
});
