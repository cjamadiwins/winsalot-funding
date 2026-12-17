import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { TELECOM_LOGO_ASPECT, TELECOM_LOGO_ASSETS } from "../telecom/config";
import { buildQuoteDocument } from "../telecom/quote-document";
import { renderQuotePdf } from "../telecom/quote-pdf";

// JPEG header: SOI marker, then the SOF0/SOF2 segment carries height/width.
function jpegSize(buf: Buffer): { w: number; h: number } {
  expect(buf.subarray(0, 2).toString("hex")).toBe("ffd8");
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc2) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error("no SOF marker");
}

describe("Bell and Rogers logo assets", () => {
  it("are configured, present as JPEGs, and match their recorded proportions", () => {
    expect(TELECOM_LOGO_ASSETS).toMatchObject({ bell: "/telecom-logos/bell-logo.jpg", rogers: "/telecom-logos/rogers-logo.jpg" });
    for (const p of ["bell", "rogers"] as const) {
      const file = join("public", TELECOM_LOGO_ASSETS[p]!);
      expect(existsSync(file)).toBe(true);
      const { w, h } = jpegSize(readFileSync(file));
      expect(w / h).toBeCloseTo(TELECOM_LOGO_ASPECT[p], 2);
    }
  });
  it("appear in the quotation PDF for a comparison quote", async () => {
    const doc = buildQuoteDocument({
      ref: "WQ-TEST", issuedOn: "2026-12-17", validityDays: 30,
      customer: { businessName: "Test Co", contactName: "Pat", email: "p@test.invalid", phone: "", serviceAddress: "1 Test St", city: "Toronto" },
      input: { province: "ON", mode: "compare", asOf: "2026-12-17", selections: { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } }, currentMonthlyBillCents: null },
      catalogue: MOCK_CATALOGUE,
    });
    const pdf = await renderQuotePdf(doc);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    // two provider logos + the Winsalot logo are embedded as image XObjects
    expect((pdf.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
