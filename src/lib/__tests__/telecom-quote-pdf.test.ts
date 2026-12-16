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
