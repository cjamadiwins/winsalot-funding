import { describe, expect, it } from "vitest";
import { allowedNextStages, canTransition, isTerminalStage } from "../telecom/pipeline";
import {
  agentIncentiveCents, canCommissionTransition, expectedCommissionCents, summarizeCommissions, type CommissionRule,
} from "../telecom/commission";
import {
  canSendToPartner, canSubmissionTransition, findDuplicate, validateSubmission, type SubmissionDraft,
} from "../telecom/submission";

describe("pipeline", () => {
  it("allows forward skips before submission but not backwards", () => {
    expect(canTransition("new_lead", "interested")).toBe(true);
    expect(canTransition("interested", "contacted")).toBe(false);
  });
  it("advances one step at a time after acceptance", () => {
    expect(canTransition("customer_accepted", "submitted_to_partner")).toBe(true);
    expect(canTransition("customer_accepted", "order_confirmed")).toBe(false);
    expect(allowedNextStages("order_confirmed")).toContain("service_activated");
  });
  it("terminal stages have no exits and service_unavailable only pre-submission", () => {
    expect(isTerminalStage("commission_received")).toBe(true);
    expect(allowedNextStages("cancelled")).toEqual([]);
    expect(canTransition("submitted_to_partner", "service_unavailable")).toBe(false);
    expect(canTransition("contacted", "service_unavailable")).toBe(true);
  });
  it("follow_up can resume", () => {
    expect(canTransition("follow_up", "contacted")).toBe(true);
  });
});

const rule: CommissionRule = {
  id: "r1", provider: "bell", kind: "internet", basis: "flat_cents",
  tiers: [{ minUnits: 1, amount: 5000 }, { minUnits: 10, amount: 7500 }], agentShareBp: 2000, confirmed: true,
};
describe("commission", () => {
  const line = { provider: "bell" as const, kind: "internet" as const, monthlyCents: 6995, unitsInPeriod: 1 };
  it("is null with no rule or unconfirmed rule", () => {
    expect(expectedCommissionCents(line, [])).toBeNull();
    expect(expectedCommissionCents(line, [{ ...rule, confirmed: false }])).toBeNull();
    expect(expectedCommissionCents({ ...line, provider: "rogers" }, [rule])).toBeNull();
  });
  it("applies tiers", () => {
    expect(expectedCommissionCents(line, [rule])).toBe(5000);
    expect(expectedCommissionCents({ ...line, unitsInPeriod: 10 }, [rule])).toBe(7500);
  });
  it("supports percent basis and prefers exact kind over any", () => {
    const pct: CommissionRule = { ...rule, id: "r2", kind: "any", basis: "percent_of_monthly_bp", tiers: [{ minUnits: 1, amount: 5000 }] };
    expect(expectedCommissionCents(line, [pct])).toBe(3498);
    expect(expectedCommissionCents(line, [pct, rule])).toBe(5000);
  });
  it("agent incentive null unless share configured", () => {
    expect(agentIncentiveCents(5000, rule)).toBe(1000);
    expect(agentIncentiveCents(5000, { ...rule, agentShareBp: null })).toBeNull();
    expect(agentIncentiveCents(null, rule)).toBeNull();
  });
  it("summarizes per provider with chargebacks", () => {
    const s = summarizeCommissions([
      { provider: "bell", status: "received", cents: 5000 },
      { provider: "bell", status: "charged_back", cents: 1000 },
      { provider: "rogers", status: "expected", cents: 3000 },
    ]);
    expect(s.byProvider.bell.netReceived).toBe(4000);
    expect(s.byProvider.rogers.expected).toBe(3000);
    expect(s.all.netReceived).toBe(4000);
  });
  it("status transitions are forward only", () => {
    expect(canCommissionTransition("expected", "earned")).toBe(true);
    expect(canCommissionTransition("received", "charged_back")).toBe(true);
    expect(canCommissionTransition("earned", "expected")).toBe(false);
  });
});

const draft: SubmissionDraft = {
  provider: "bell", businessName: "Acme", contactName: "Jo", phone: "(416) 555-0100", email: "jo@acme.test",
  serviceAddress: "1 Main St, Toronto", province: "ON", quoteRef: "WQ-2026-000001", quotePdfAttached: true,
  consentGiven: true, consentRecordedAt: "2026-12-16T00:00:00Z",
};
describe("submission", () => {
  it("validates a complete draft", () => expect(validateSubmission(draft)).toEqual([]));
  it("reports every missing requirement", () => {
    const errs = validateSubmission({ ...draft, businessName: "", phone: "123", email: "x", quoteRef: null, quotePdfAttached: false, consentGiven: false });
    expect(errs.length).toBe(6);
  });
  it("detects duplicates across phone formats, ignoring rejected and other providers", () => {
    const other = { ...draft, phone: "+1 416-555-0100", email: "different@x.test", serviceAddress: "9 Other Rd" };
    expect(findDuplicate(other, [{ id: "s1", draft, status: "sent" }])).toBe("s1");
    expect(findDuplicate(other, [{ id: "s1", draft, status: "rejected" }])).toBeNull();
    expect(findDuplicate({ ...other, provider: "rogers" }, [{ id: "s1", draft, status: "sent" }])).toBeNull();
  });
  it("requires admin approval before sending", () => {
    expect(canSubmissionTransition("draft", "sent")).toBe(false);
    expect(canSubmissionTransition("pending_approval", "approved")).toBe(true);
    expect(canSendToPartner("pending_approval", null)).toBe(false);
    expect(canSendToPartner("approved", null)).toBe(false);
    expect(canSendToPartner("approved", "admin-1")).toBe(true);
  });
});
