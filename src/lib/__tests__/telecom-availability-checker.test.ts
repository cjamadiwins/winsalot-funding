import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TELECOM_AVAILABILITY_URLS } from "@/lib/telecom/config";

describe("Service Availability Checker (internal only)", () => {
  it("points at the official Bell and Rogers business internet pages", () => {
    expect(TELECOM_AVAILABILITY_URLS.bell).toBe("https://business.bell.ca/shop/small-business/internet/packages");
    expect(TELECOM_AVAILABILITY_URLS.rogers).toBe("https://www.rogers.com/business/internet-services/internet");
  });
  it("is shown on the campaign pages only, opening in a new tab safely", () => {
    expect(readFileSync("src/components/telecom/ProviderCampaign.tsx", "utf8")).toMatch(/<ServiceAvailabilityChecker provider=\{provider\}/);
    expect(readFileSync("src/components/telecom/ServiceAvailabilityChecker.tsx", "utf8")).toMatch(/target="_blank"[\s\S]*rel="noopener noreferrer"/);
  });
  it("never reaches quotes, emails, PDFs or order code", () => {
    const dir = "src/lib/telecom";
    for (const f of readdirSync(dir).filter((x) => /^(quote|order|email|partner|notif)/.test(x) && /\.tsx?$/.test(x))) {
      expect(readFileSync(`${dir}/${f}`, "utf8"), f).not.toMatch(/TELECOM_AVAILABILITY_URLS|ServiceAvailability|Service Availability Checker/i);
    }
    for (const f of ["QuoteBuilder.tsx", "SubmitOrderButton.tsx"]) {
      try { expect(readFileSync(`src/components/telecom/${f}`, "utf8")).not.toMatch(/ServiceAvailability/); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    }
  });
});
