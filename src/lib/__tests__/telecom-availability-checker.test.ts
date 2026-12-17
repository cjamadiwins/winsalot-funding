import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TELECOM_AVAILABILITY_URLS, TELECOM_TELUS_FIBRE_LABEL, TELECOM_TELUS_FIBRE_NOTE, TELECOM_TELUS_FIBRE_URL } from "@/lib/telecom/config";

describe("Service Availability Checker (internal only)", () => {
  it("points at the official Bell and Rogers business internet pages", () => {
    expect(TELECOM_AVAILABILITY_URLS.bell).toBe("https://business.bell.ca/shop/small-business/internet/packages");
    expect(TELECOM_AVAILABILITY_URLS.rogers).toBe("https://www.rogers.com/business/internet-services/internet");
  });
  it("is shown on the campaign pages only, opening in a new tab safely", () => {
    expect(readFileSync("src/components/telecom/ProviderCampaign.tsx", "utf8")).toMatch(/<ServiceAvailabilityChecker provider=\{provider\}/);
    expect(readFileSync("src/components/telecom/ServiceAvailabilityChecker.tsx", "utf8")).toMatch(/target="_blank"[\s\S]*rel="noopener noreferrer"/);
  });
  it("has Bell (blue) and Rogers (red) 'Check Service Availability' buttons on the dashboards and the quote builder", () => {
    const c = readFileSync("src/components/telecom/ServiceAvailabilityChecker.tsx", "utf8");
    expect(c).toContain("Bell – Check Service Availability");
    expect(c).toContain("Rogers – Check Service Availability");
    expect(c).toMatch(/provider === "bell" \? "#0057B8" : "#DA291C"/);
    expect(readFileSync("src/components/telecom/QuoteBuilder.tsx", "utf8")).toMatch(/<ServiceAvailabilityButton provider=\{p\} \/>/);
  });
  it("TELUS fibre check: Bell quote builder in AB/BC only, internal, new tab, with the note", () => {
    const c = readFileSync("src/components/telecom/ServiceAvailabilityChecker.tsx", "utf8");
    expect(TELECOM_TELUS_FIBRE_URL).toBe("https://www.telus.com/en/business/small/internet/business-internet-plans");
    expect(TELECOM_TELUS_FIBRE_LABEL).toBe("Check Fibre Availability – AB & BC");
    expect(TELECOM_TELUS_FIBRE_NOTE).toBe("Preliminary fibre availability check. Final Bell service eligibility requires confirmation from our sales partner.");
    expect(c).toMatch(/target="_blank"[\s\S]*rel="noopener noreferrer"/);
    expect(readFileSync("src/components/telecom/QuoteBuilder.tsx", "utf8")).toMatch(/p === "bell" && \(province === "AB" \|\| province === "BC"\) && <div className="mb-3"><TelusFibreAvailabilityButton/);
    expect(readFileSync("src/components/telecom/ProviderCampaign.tsx", "utf8")).not.toMatch(/Telus/i);
  });
  it("never reaches quotes, emails, PDFs or order code", () => {
    const dir = "src/lib/telecom";
    for (const f of readdirSync(dir).filter((x) => /^(quote|order|email|partner|notif)/.test(x) && /\.tsx?$/.test(x))) {
      expect(readFileSync(`${dir}/${f}`, "utf8"), f).not.toMatch(/TELECOM_AVAILABILITY_URLS|TELECOM_TELUS_(BUSINESS|WIRELESS|FIBRE)|ServiceAvailability|Service Availability Checker/i);
    }
    for (const f of ["SubmitOrderButton.tsx", "OrderForm.tsx"]) {
      try { expect(readFileSync(`src/components/telecom/${f}`, "utf8")).not.toMatch(/ServiceAvailability/); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    }
  });
});
