import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE, activateProvince, formatCents, itemsFor, quotableProvinces, type Catalogue } from "../telecom/catalogue";
import { buildQuote, formatQuoteRef, nextQuoteStatus, parseQuoteRef, QUOTE_DISCLAIMER } from "../telecom/quote-engine";

const ASOF = "2026-12-16";
const bell = (internetId: string, extra = {}) => buildQuote({ province: "ON", mode: "bell", selections: { bell: { internetId } }, asOf: ASOF, ...extra }, MOCK_CATALOGUE).quotes[0];

describe("catalogue seed matches the supplied price sheet", () => {
  const price = (id: string) => MOCK_CATALOGUE.items.find((i) => i.id === id)?.monthlyCents;
  it("Bell Ontario", () => {
    expect([5, 10, 15, 25].map((s) => price(`bell-on-${s}`))).toEqual([4995, 4995, 4995, 4995]);
    expect(price("bell-on-50")).toBe(5995);
    expect(price("bell-on-100")).toBe(6495);
    expect(price("bell-on-1000")).toBe(6995);
    expect(price("bell-on-1500")).toBe(7495);
    expect(price("bell-on-3000")).toBe(8995);
    expect(price("bell-on-8000")).toBe(18500);
  });
  it("Bell AB/BC, Rogers and landline", () => {
    expect(price("bell-abbc-1500")).toBe(7500);
    expect(price("rogers-1500-fttb")).toBe(8000);
    expect(price("rogers-1500-nonfttb")).toBe(9000);
    expect([40, 55, 65].map((n) => price(`rogers-mobile-${n}`))).toEqual([4000, 5500, 6500]);
    expect(price("bell-landline")).toBe(2871);
  });
  it("Bell Quebec pricing (standby)", () => {
    expect([5, 10, 15, 25].map((s) => price(`bell-qc-${s}`))).toEqual([4495, 4495, 4495, 4495]);
    expect([50, 100, 1000, 1500, 3000, 8000].map((s) => price(`bell-qc-${s}`))).toEqual([5995, 5995, 6995, 7495, 8495, 14995]);
    const qc = MOCK_CATALOGUE.items.filter((i) => i.provider === "bell" && i.provinces.includes("QC"));
    expect(qc.length).toBe(10);
    for (const i of qc.filter((x) => x.speedMbps !== 8000)) {
      expect([i.termMonths, i.termConfirmed, i.signupCreditCents, i.creditMonth, i.creditConfirmed]).toEqual([36, true, 35000, 2, true]);
    }
    const g8 = qc.find((x) => x.speedMbps === 8000)!;
    expect([g8.termMonths, g8.termConfirmed, g8.signupCreditCents, g8.creditMonth, g8.creditConfirmed]).toEqual([36, true, 35000, 2, true]);
  });
  it("Ontario pricing is untouched by the Quebec addition", () => {
    expect(price("bell-on-5")).toBe(4995);
    expect(price("bell-on-3000")).toBe(8995);
    expect(price("bell-on-8000")).toBe(18500);
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "ON", ASOF).length).toBe(10);
  });
  it("Quebec is on standby until an admin activates it", () => {
    expect(quotableProvinces(MOCK_CATALOGUE)).toEqual(["ON", "AB", "BC", "SK", "MB", "NB", "NL", "NS", "PE", "YT", "NT", "NU"]);
    const blocked = buildQuote({ province: "QC", mode: "bell", selections: { bell: { internetId: "bell-qc-1000" } }, asOf: ASOF }, MOCK_CATALOGUE);
    expect(blocked.quotes).toEqual([]);
    expect(blocked.issuable).toBe(false);
    const open = activateProvince(MOCK_CATALOGUE, "QC");
    expect(MOCK_CATALOGUE.settings.standbyProvinces).toEqual(["QC"]); // input not mutated
    const q = buildQuote({ province: "QC", mode: "bell", selections: { bell: { internetId: "bell-qc-1000" } }, asOf: ASOF }, open);
    expect(q.quotes[0].subtotalCents).toBe(6995);
    expect(q.quotes[0].taxCents).toBe(1048); // 5% (350) + 9.975% (698) of 69.95, rounded per component
    expect(q.issuable).toBe(false); // taxes unconfirmed -> preview only
    expect(q.quotes[0].appliedCreditsCents).toBe(35000);
  });
  it("a quote is issuable only once taxes are confirmed", () => {
    const open = activateProvince(MOCK_CATALOGUE, "QC");
    const confirmed: Catalogue = {
      ...open,
      taxRates: open.taxRates.map((t) => (t.province === "QC" ? { ...t, confirmed: true } : t)),
      settings: { ...open.settings, priceTaxTreatmentConfirmed: true },
    };
    expect(buildQuote({ province: "QC", mode: "bell", selections: { bell: { internetId: "bell-qc-1000" } }, asOf: ASOF }, confirmed).issuable).toBe(true);
  });
  it("province filtering: other provinces only see their own items", () => {
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "ON", ASOF).length).toBe(10);
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "AB", ASOF).map((i) => i.id)).toEqual(["bell-abbc-1500"]);
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "BC", ASOF).map((i) => i.id)).toEqual(["bell-abbc-1500"]);
  });
});

describe("Bell quote", () => {
  it("adds Ontario HST and applies the confirmed $350 credit (<=3 Gbps)", () => {
    const q = bell("bell-on-1000");
    expect(q.subtotalCents).toBe(6995);
    expect(q.taxCents).toBe(909); // 13% of 69.95 = 9.0935
    expect(q.monthlyTotalCents).toBe(7904);
    expect(q.appliedCreditsCents).toBe(35000);
    expect(q.termMonths).toBe(36);
  });
  it("8 Gbps carries the $350 credit; AB/BC carry none; all carry the confirmed 36-month term", () => {
    const q8 = bell("bell-on-8000");
    expect(q8.appliedCreditsCents).toBe(35000);
    expect(q8.credits[0]).toMatchObject({ cents: 35000, month: 2, applied: true });
    expect(q8.termMonths).toBe(36);
    expect(q8.warnings.join(" ")).not.toMatch(/term/i);
    expect(q8.warnings.join(" ")).not.toMatch(/sign-up credit/i);
    const ab = buildQuote({ province: "AB", mode: "bell", selections: { bell: { internetId: "bell-abbc-1500" } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(ab.appliedCreditsCents).toBe(0);
    expect(ab.credits).toEqual([]);
    expect(ab.warnings.join(" ")).not.toMatch(/sign-up credit/i);
    expect(ab.termMonths).toBe(36);
    expect(ab.taxes.map((t) => t.name)).toEqual(["GST"]);
  });
  it("BC applies GST and PST", () => {
    const q = buildQuote({ province: "BC", mode: "bell", selections: { bell: { internetId: "bell-abbc-1500" } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(q.taxes).toEqual([{ name: "GST", cents: 375 }, { name: "PST", cents: 525 }]);
  });
  it("rejects an item that is not available in the province", () => {
    const q = buildQuote({ province: "AB", mode: "bell", selections: { bell: { internetId: "bell-on-1000" } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(q.errors[0]).toMatch(/not available in AB/);
  });
  it("landline and savings vs the current bill", () => {
    const q = buildQuote({ province: "ON", mode: "bell", selections: { bell: { internetId: "bell-on-100", landlineQty: 2 } }, currentMonthlyBillCents: 20000, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(q.subtotalCents).toBe(6495 + 2 * 2871);
    expect(q.monthlySavingsCents).toBe(20000 - q.monthlyTotalCents);
  });
});

describe("Rogers quote", () => {
  it("multiple mobile lines and the $10 internet discount with a Rogers cellphone plan", () => {
    // Rogers mobility is only offered once its pricing/availability are confirmed; confirm it here to test the maths.
    const cat: Catalogue = { ...MOCK_CATALOGUE, items: MOCK_CATALOGUE.items.map((i) => (i.provider === "rogers" ? { ...i, provincesConfirmed: true } : i)) };
    const q = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { internetId: "rogers-1500-fttb", mobileLines: [{ planId: "rogers-mobile-40", qty: 3 }, { planId: "rogers-mobile-55", qty: 1 }] } }, asOf: ASOF }, cat).quotes[0];
    expect(q.discounts).toEqual([{ label: expect.stringContaining("$10"), cents: 1000 }]);
    expect(q.subtotalCents).toBe(8000 - 1000 + 3 * 4000 + 5500);
    expect(q.warnings.join(" ")).toMatch(/eligible Rogers cellphone plans/i);
  });
  it("no discount without a mobility line", () => {
    const q = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { internetId: "rogers-1500-nonfttb" } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(q.discounts).toEqual([]);
    expect(q.subtotalCents).toBe(9000);
  });
  it("never applies an unconfirmed bundle rule", () => {
    const cat: Catalogue = { ...MOCK_CATALOGUE, bundleRules: MOCK_CATALOGUE.bundleRules.map((r) => ({ ...r, confirmed: false })) };
    const q = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { internetId: "rogers-1500-fttb", mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }] } }, asOf: ASOF }, cat).quotes[0];
    expect(q.discounts).toEqual([]);
    expect(q.warnings.join(" ")).toMatch(/not confirmed, not applied/);
  });
});

describe("side-by-side comparison", () => {
  it("quotes both providers and names the cheaper one", () => {
    const r = buildQuote({ province: "ON", mode: "compare", selections: { bell: { internetId: "bell-on-1500" }, rogers: { internetId: "rogers-1500-fttb" } }, asOf: ASOF }, MOCK_CATALOGUE);
    expect(r.quotes.map((q) => q.provider)).toEqual(["bell", "rogers"]);
    expect(r.cheaper).toBe("bell");
    expect(r.disclaimer).toBe(QUOTE_DISCLAIMER);
  });
  it("no winner when either side has an error", () => {
    const r = buildQuote({ province: "ON", mode: "compare", selections: { bell: { internetId: "bell-on-1500" }, rogers: {} }, asOf: ASOF }, MOCK_CATALOGUE);
    expect(r.cheaper).toBeNull();
  });
});

describe("promotion expiry, validation and references", () => {
  it("an expired promotion cannot be quoted", () => {
    const cat: Catalogue = { ...MOCK_CATALOGUE, items: MOCK_CATALOGUE.items.map((i) => (i.id === "bell-on-100" ? { ...i, promoExpires: "2026-12-01" } : i)) };
    expect(buildQuote({ province: "ON", mode: "bell", selections: { bell: { internetId: "bell-on-100" } }, asOf: ASOF }, cat).quotes[0].errors[0]).toMatch(/expired/);
    expect(itemsFor(cat, "bell", "internet", "ON", ASOF).some((i) => i.id === "bell-on-100")).toBe(false);
  });
  it("rejects bad quantities and an unsupported province", () => {
    const q = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 1.5 }] } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(q.errors.length).toBeGreaterThan(0);
    expect(buildQuote({ province: "XX" as never, mode: "bell", selections: {}, asOf: ASOF }, MOCK_CATALOGUE).quotes).toEqual([]);
  });
  it("quote references are stable and parse back", () => {
    expect(formatQuoteRef(2026, 123)).toBe("WQ-2026-000123");
    expect(parseQuoteRef("WQ-2026-000123")).toEqual({ year: 2026, seq: 123 });
    expect(parseQuoteRef("bad")).toBeNull();
    expect(() => formatQuoteRef(2026, 0)).toThrow();
  });
  it("status only moves forward; final states stick", () => {
    expect(nextQuoteStatus("sent", "opened")).toBe("opened");
    expect(nextQuoteStatus("opened", "delivered")).toBe("opened");
    expect(nextQuoteStatus("accepted", "opened")).toBe("accepted");
    expect(nextQuoteStatus("opened", "expired")).toBe("expired");
  });
  it("formats money", () => { expect(formatCents(7904)).toBe("$79.04"); expect(formatCents(-5)).toBe("-$0.05"); });
});
