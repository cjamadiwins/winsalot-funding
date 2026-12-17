import { describe, expect, it } from "vitest";
import { itemsFor, MOCK_CATALOGUE, type ProvinceCode } from "../telecom/catalogue";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText } from "../telecom/quote-document";
import { buildOrderPartnerEmailHtml, buildOrderPartnerEmailText, cleanOrderForm, snapshotFromQuote, validateOrderForm } from "../telecom/order";
import { pruneSelectionsForProvince, type ProviderSelection, type QuoteMode } from "../telecom/quote-engine";
import { renderQuotePdf } from "../telecom/quote-pdf";

// Alberta and British Columbia quoting: Rogers Business Internet and Bell
// Business Landline are offered at the Ontario pricing, Bell Internet 1.5 Gbps
// is CA$75, provincial taxes are calculated and the province controls what can
// be quoted. Ontario and Quebec are checked as unchanged.
const ASOF = "2026-12-17";
const cust = { businessName: "Test Co", contactName: "Pat Tester", email: "pat@test.invalid", phone: "403-555-0100", serviceAddress: "1 Test St", city: "Calgary" };
const mk = (province: ProvinceCode, mode: QuoteMode, selections: { bell?: ProviderSelection; rogers?: ProviderSelection }) => ({
  ...buildQuoteDocument({ ref: "WQ-2026-000042", issuedOn: ASOF, validityDays: 30, customer: cust, input: { province, mode, selections, asOf: ASOF }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS }),
  isPreview: false, previewReason: null,
});
const bellNet = (p: ProvinceCode) => (p === "ON" ? "bell-on-1500" : "bell-abbc-1500");
const row = (p: ReturnType<typeof mk>["providers"][number]) => [p.subtotal, p.taxes.map((t) => `${t.name} ${t.amount}`).join(" + "), p.monthlyTotal];

describe.each([
  ["AB", "Alberta", [["GST", "$4.75"]], "$99.75", [["GST", "$4.25"]], "$89.25", "$78.75", "$30.15", "$108.90"],
  ["BC", "British Columbia", [["GST", "$4.75"], ["PST", "$6.65"]], "$106.40", [["GST", "$4.25"], ["PST", "$5.95"]], "$95.20", "$84.00", "$32.16", "$116.16"],
] as const)("%s (%s)", (code, _name, fttbTax, fttbTotal, nonTax, nonTotal, bellTotal, landTotal, comboTotal) => {
  const prov = code as ProvinceCode;
  it("Rogers Business Internet 1.5 Gbps (Western Canada list): $95 internet only and $85 bundled, 36 months, CA$600 credit, tax calculated", () => {
    expect(itemsFor(MOCK_CATALOGUE, "rogers", "internet", prov, ASOF).filter((i) => i.speedMbps === 1500 && i.termMonths === 36).map((i) => [i.id, i.monthlyCents, i.termMonths])).toEqual([["rogers-w-1500-3y-bundle", 8500, 36], ["rogers-w-1500-3y-solo", 9500, 36]]);
    const f = mk(prov, "rogers", { rogers: { internetId: "rogers-w-1500-3y-solo" } }).providers[0];
    const n = mk(prov, "rogers", { rogers: { internetId: "rogers-w-1500-3y-bundle" } }).providers[0];
    expect(f.errors).toEqual([]);
    expect([f.subtotal, f.taxes.map((t) => [t.name, t.amount]), f.monthlyTotal]).toEqual(["$95.00", fttbTax.map((x) => [...x]), fttbTotal]);
    expect([n.subtotal, n.taxes.map((t) => [t.name, t.amount]), n.monthlyTotal]).toEqual(["$85.00", nonTax.map((x) => [...x]), nonTotal]);
    expect(f.term).toBe("36-month term");
    expect(f.billCredits?.map((x) => x.text)).toEqual(["CA$600.00 one-time bill credit applied to your bill"]);
    expect(f.promotions).toEqual([]); // shown once, in the green box
    // the credit is separate: the monthly price is the plain package price
    expect(f.subtotal).toBe("$95.00");
  });
  it("Bell Business Internet 1.5 Gbps is $75, a 36-month term and NO bill credit (the $350 credit is Ontario only)", () => {
    const b = mk(prov, "bell", { bell: { internetId: "bell-abbc-1500" } }).providers[0];
    expect([b.subtotal, b.monthlyTotal, b.term]).toEqual(["$75.00", bellTotal, "36-month term"]);
    expect(b.billCredits ?? []).toEqual([]);
    expect(b.promotions ?? []).toEqual([]);
    expect(b.internetRows.some((r) => r.label === "Promotional credit")).toBe(false); // section hidden entirely
    expect(b.notes.join(" ")).not.toMatch(/credit/i); // no "credit to be confirmed" note either
    expect(b.benefits?.items).toHaveLength(2);
    expect(snapshotFromQuote(mk(prov, "bell", { bell: { internetId: "bell-abbc-1500" } }), "bell", 1)!.credits).toEqual([]);
  });
  it("Bell Business Landline: $28.71, features, 36 months, standalone or combined, and NO CA$150 credit in AB/BC", () => {
    const l = mk(prov, "bell", { bell: { landlineQty: 1 } }).providers[0];
    expect(l.errors).toEqual([]);
    expect([l.subtotal, l.monthlyTotal, l.term]).toEqual(["$28.71", landTotal, "36-month term"]);
    expect(l.billCredits ?? []).toEqual([]);
    expect(l.planDetails?.flatMap((d) => d.features.map((f) => f.text))).toEqual(expect.arrayContaining(["All included calling features", "Call Display", "Call Waiting", "Call Forwarding", "Voicemail"]));
    const c = mk(prov, "bell", { bell: { internetId: "bell-abbc-1500", landlineQty: 1, layout: "combined" } }).providers[0];
    expect([c.subtotal, c.monthlyTotal]).toEqual(["$103.71", comboTotal]);
    expect(c.billCredits ?? []).toEqual([]); // no Bell credits at all in AB/BC
    // separate options: the landline is its own option, price never merged into the internet
    const s = mk(prov, "bell", { bell: { internetIds: ["bell-abbc-1500"], landlineQty: 1, layout: "separate" } });
    expect(s.providers.map((p) => p.subtotal)).toEqual(["$75.00", "$28.71"]);
  });
  it("a combined Bell + Rogers comparison works", () => {
    const d = mk(prov, "compare", { bell: { internetId: "bell-abbc-1500", landlineQty: 1 }, rogers: { internetId: "rogers-w-1500-3y-solo" } });
    expect(d.providers.map((p) => p.errors)).toEqual([[], []]);
    expect(d.providers.map((p) => row(p)[0])).toEqual(["$103.71", "$95.00"]);
  });
  it("the province controls the packages: Ontario-only Bell speeds and Quebec are not quotable here", () => {
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", prov, ASOF).map((i) => i.id)).toEqual(["bell-abbc-1500"]);
    expect(mk(prov, "bell", { bell: { internetId: "bell-on-100" } }).providers[0].errors.join(" ")).toMatch(/not available in/);
  });
  it("quotation email (text + HTML) and PDF show the credits in green and the before/after-tax pricing", async () => {
    const d = mk(prov, "compare", { bell: { internetId: "bell-abbc-1500", landlineQty: 1 }, rogers: { internetId: "rogers-w-1500-3y-solo" } });
    const text = buildQuoteEmailText(d, "Agent").body;
    const html = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://x.test" });
    for (const t of ["CA$600.00 one-time bill credit applied to your bill", "$95.00", "$103.71", "36-month"]) expect(text, t).toContain(t);
    // Rogers and landline credits use the same green box.
    expect(html).toMatch(/color:#15803d">CA\$600\.00 one-time bill credit applied to your bill/);
    expect(html).not.toContain("CA$350"); // no Bell internet credit in AB/BC
    expect(text).not.toContain("CA$350");
    expect(html).not.toContain("Promotional credit");
    expect(html).not.toContain("CA$150"); // no landline credit in AB/BC
    expect(text).not.toContain("CA$150");
    expect(html).toContain("/telecom-logos/bell-logo.jpg");
    expect(html).toContain("/telecom-logos/rogers-logo.jpg");
    expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
  }, 30000);
  it("the order form accepts the province and the order summary for Sarsh Solutions carries the pricing, credits and term", () => {
    const d = mk(prov, "compare", { bell: { internetId: "bell-abbc-1500", landlineQty: 1 }, rogers: { internetId: "rogers-w-1500-3y-bundle" } });
    for (const [provider, subtotal, credit] of [["bell", "$103.71", ""], ["rogers", "$85.00", "CA$600.00 one-time bill credit applied to your bill"]] as const) {
      const form = cleanOrderForm({ ownerName: "Pat Tester", legalBusinessName: "Test Co", customerEmail: "pat@test.invalid", contactNumber: "403-555-0100", serviceAddress: "1 Test St", businessAddressSame: true, siteContactName: "Sam", siteContactNumber: "403-555-0111", province: code, postalCode: code === "AB" ? "T2P 1J9" : "V6B 1A1", provider, optionIndex: 1, notes: "", consentGiven: true });
      expect(validateOrderForm(form)).toEqual([]);
      const snap = snapshotFromQuote(d, provider, 1)!;
      expect(snap.subtotal).toBe(subtotal);
      const { consentGiven: _c, optionIndex: _o, ...rest } = form; void _c; void _o;
      const input = { partnerName: "Mr. Singh", ref: "ORD-2026-000001", details: { ...rest, consentRecordedAt: ASOF }, snapshot: snap, submittedAt: ASOF, submittedBy: "Agent" };
      const mail = buildOrderPartnerEmailText(input).body;
      for (const t of [subtotal, "Monthly total (after tax)", credit, "36-month term", `${code} `]) expect(mail, t).toContain(t);
      expect(mail).not.toContain("CA$150");
      expect(mail).not.toContain("CA$350");
      expect(mail).toMatch(code === "BC" ? /GST[\s\S]*PST/ : /GST/);
      expect(buildOrderPartnerEmailHtml(input, { siteUrl: "https://x.test" })).toContain(credit || "Monthly total");
    }
  });
});

describe("unchanged: Ontario and Quebec", () => {
  it("Ontario prices are untouched", () => {
    expect(mk("ON", "bell", { bell: { internetId: "bell-on-1500" } }).providers[0].subtotal).toBe("$74.95");
    expect(mk("ON", "rogers", { rogers: { internetId: "rogers-1500-fttb" } }).providers[0].monthlyTotal).toBe("$90.40");
    expect(mk("ON", "bell", { bell: { landlineQty: 1 } }).providers[0].monthlyTotal).toBe("$32.44");
    expect(itemsFor(MOCK_CATALOGUE, "rogers", "mobility", "ON", ASOF).map((i) => i.monthlyCents)).toEqual([4000, 5500, 6500]);
  });
  it("Quebec stays closed for quoting (standby) and Rogers internet is not offered there", () => {
    expect(itemsFor(MOCK_CATALOGUE, "rogers", "internet", "QC", ASOF)).toEqual([]);
    expect(MOCK_CATALOGUE.settings.standbyProvinces).toEqual(["QC"]);
    expect(MOCK_CATALOGUE.taxRates.find((t) => t.province === "QC")?.confirmed).toBe(false);
  });
});

describe("switching province in the builder", () => {
  it("drops packages that are not offered in the new province and keeps the ones that are", () => {
    const sel = {
      bell: { internetIds: ["bell-on-1000", "bell-on-1500"], internetId: "bell-on-100", landlineQty: 2, mobileLines: [], layout: "separate" as const },
      rogers: { internetIds: ["rogers-1500-fttb", "rogers-w-300-5y-bundle"], mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }], landlineQty: 0 },
    };
    const ab = pruneSelectionsForProvince(sel, MOCK_CATALOGUE, "AB", ASOF);
    expect(ab.bell).toMatchObject({ internetIds: [], internetId: null, landlineQty: 2 });
    expect(ab.rogers).toMatchObject({ internetIds: ["rogers-w-300-5y-bundle"], mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }] });
    const qc = pruneSelectionsForProvince(sel, MOCK_CATALOGUE, "QC", ASOF);
    expect(qc.rogers).toMatchObject({ internetIds: [] });
  });
});
