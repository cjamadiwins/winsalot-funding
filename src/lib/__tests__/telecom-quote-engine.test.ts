import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE, formatCents, itemsFor, type Catalogue } from "../telecom/catalogue";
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
  it("province filtering: Quebec and others have no items", () => {
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "ON", ASOF).length).toBe(10);
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "AB", ASOF).map((i) => i.id)).toEqual(["bell-abbc-1500"]);
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "QC" as never, ASOF)).toEqual([]);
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
  it("withholds credits and term that are not confirmed (8 Gbps, AB/BC)", () => {
    const q8 = bell("bell-on-8000");
    expect(q8.appliedCreditsCents).toBe(0);
    expect(q8.termMonths).toBeNull();
    expect(q8.warnings.join(" ")).toMatch(/not confirmed|to be confirmed/i);
    const ab = buildQuote({ province: "AB", mode: "bell", selections: { bell: { internetId: "bell-abbc-1500" } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
    expect(ab.appliedCreditsCents).toBe(0);
    expect(ab.termMonths).toBeNull();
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
    const q = buildQuote({ province: "ON", mode: "rogers", selections: { rogers: { internetId: "rogers-1500-fttb", mobileLines: [{ planId: "rogers-mobile-40", qty: 3 }, { planId: "rogers-mobile-55", qty: 1 }] } }, asOf: ASOF }, MOCK_CATALOGUE).quotes[0];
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
    expect(buildQuote({ province: "QC" as never, mode: "bell", selections: {}, asOf: ASOF }, MOCK_CATALOGUE).quotes).toEqual([]);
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
