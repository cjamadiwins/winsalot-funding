import { describe, expect, it } from "vitest";
import {
  TELECOM_INITIAL_PROVINCE_CODE,
  TELECOM_NAV_LINKS,
  TELECOM_PROVINCES,
  isTelecomEnabled,
  isTelecomProvinceServiceable,
} from "../telecom/config";
import { findActiveNavHref, flattenNavItems } from "../crm-nav-active";

describe("telecom kill switch", () => {
  it("is off unless TELECOM_ENABLED is exactly 'true'", () => {
    expect(isTelecomEnabled({})).toBe(false);
    expect(isTelecomEnabled({ TELECOM_ENABLED: "1" })).toBe(false);
    expect(isTelecomEnabled({ TELECOM_ENABLED: "TRUE" })).toBe(false);
    expect(isTelecomEnabled({ TELECOM_ENABLED: "true" })).toBe(true);
  });
});

describe("province focus", () => {
  it("prioritises Ontario and excludes Quebec", () => {
    expect(TELECOM_INITIAL_PROVINCE_CODE).toBe("ON");
    for (const code of ["ON", "AB", "BC", "SK", "MB"]) expect(TELECOM_PROVINCES.find((p) => p.code === code)?.status).toBe("active");
    expect(TELECOM_PROVINCES.find((p) => p.code === "QC")?.status).toBe("standby");
    expect(isTelecomProvinceServiceable("on")).toBe(true);
    expect(isTelecomProvinceServiceable("AB")).toBe(true);
    expect(isTelecomProvinceServiceable("BC")).toBe(true);
    expect(isTelecomProvinceServiceable("QC")).toBe(false);
    expect(isTelecomProvinceServiceable("MB")).toBe(true);
    expect(isTelecomProvinceServiceable("SK")).toBe(true);
    expect(isTelecomProvinceServiceable("NS")).toBe(false);
    expect(isTelecomProvinceServiceable(null)).toBe(false);
  });
});

describe("telecom nav", () => {
  it("has the 11 required items (incl. TELUS Internet and TELUS Mobility), all under /telecom", () => {
    expect(TELECOM_NAV_LINKS.map((l) => l.label)).toEqual([
      "Telecom Overview", "Bell Business", "Rogers Business", "TELUS Internet", "TELUS Mobility", "Telecom Call Lists",
      "Pricing Catalogue", "Customer Quotations", "Customer Orders", "Partner Submissions", "Sales & Commissions",
    ]);
    expect(TELECOM_NAV_LINKS.every((l) => l.href === "/telecom" || l.href.startsWith("/telecom/"))).toBe(true);
  });

  const group = { label: "Business Telecom", href: "group:telecom", children: TELECOM_NAV_LINKS };
  const nav = [{ label: "Dashboard", href: "/leadgen/admin" }, { label: "Leads", href: "/leadgen/admin/leads" }, group];

  it("flattenNavItems drops group headers and leaves flat lists untouched", () => {
    const flat = flattenNavItems(nav);
    expect(flat.some((i) => i.href === "group:telecom")).toBe(false);
    expect(flat).toHaveLength(2 + TELECOM_NAV_LINKS.length);
    const plain = [{ href: "/a" }, { href: "/b" }];
    expect(flattenNavItems(plain)).toEqual(plain);
  });

  it("highlights exactly one telecom item, never the overview as well", () => {
    const flat = flattenNavItems(nav);
    expect(findActiveNavHref("/telecom", "/leadgen/admin", flat)).toBe("/telecom");
    expect(findActiveNavHref("/telecom/bell", "/leadgen/admin", flat)).toBe("/telecom/bell");
    expect(findActiveNavHref("/telecom/quotes/abc", "/leadgen/admin", flat)).toBe("/telecom/quotes");
  });

  it("does not disturb existing Lead Gen matching", () => {
    const flat = flattenNavItems(nav);
    expect(findActiveNavHref("/leadgen/admin/leads", "/leadgen/admin", flat)).toBe("/leadgen/admin/leads");
    expect(findActiveNavHref("/leadgen/admin", "/leadgen/admin", flat)).toBe("/leadgen/admin");
  });
});
