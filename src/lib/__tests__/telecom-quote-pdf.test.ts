import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { buildQuoteDocument } from "../telecom/quote-document";
import { renderQuotePdf } from "../telecom/quote-pdf";

describe("quote PDF", () => {
  it("renders a side-by-side comparison to a real PDF", async () => {
    const doc = buildQuoteDocument({
      ref: "WQ-2026-000001", issuedOn: "2026-12-16", validityDays: 30,
      customer: { businessName: "Sample Bakery", contactName: "Jo Lee", email: "jo@bakery.test", phone: "416-555-0100", serviceAddress: "1 Main St", city: "Toronto" },
      catalogue: MOCK_CATALOGUE,
      input: { province: "ON", mode: "compare", asOf: "2026-12-16", currentMonthlyBillCents: 12000, selections: { bell: { internetId: "bell-on-1000" }, rogers: { internetId: "rogers-1500-fttb" } } },
    });
    const pdf = await renderQuotePdf(doc);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2000);
  }, 30000);
});

describe("promotion + branding in the PDF", () => {
  it("renders a Rogers quotation with the CA$600 bill credit and brand lines without error", async () => {
    const { buildQuoteDocument } = await import("../telecom/quote-document");
    const { DEFAULT_PROMOTIONS } = await import("../telecom/promotions");
    const { MOCK_CATALOGUE } = await import("../telecom/catalogue");
    const { renderQuotePdf } = await import("../telecom/quote-pdf");
    const mk = (promotions: typeof DEFAULT_PROMOTIONS) => buildQuoteDocument({
      ref: "WQ-2026-000009", issuedOn: "2026-12-17", validityDays: 30,
      customer: { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "", serviceAddress: "1 Test St", city: "Toronto" },
      input: { province: "ON", mode: "rogers", asOf: "2026-12-17", selections: { rogers: { internetId: "rogers-1500-fttb" } }, currentMonthlyBillCents: null },
      catalogue: MOCK_CATALOGUE, promotions,
    });
    const withPromo = await renderQuotePdf(mk(DEFAULT_PROMOTIONS));
    const without = await renderQuotePdf(mk([]));
    expect(withPromo.subarray(0, 5).toString()).toBe("%PDF-");
    expect(withPromo.length).toBeGreaterThan(without.length);
    expect(mk(DEFAULT_PROMOTIONS).providers[0].promotions?.[0].detail).toBe("CA$600.00 bill credit applied to your second invoice on your Rogers account.");
  });
});
