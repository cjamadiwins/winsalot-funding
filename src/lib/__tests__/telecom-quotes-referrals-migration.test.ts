import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

// Real-RLS check of the quotations/referrals migration on a local in-memory
// Postgres. Nothing here touches any real database.
const foundation = readFileSync("supabase/migrations/20261216000000_telecom_foundation.sql", "utf8");
const migration = readFileSync("supabase/migrations/20261216000100_telecom_quotes_referrals.sql", "utf8");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const agentA = "00000000-0000-0000-0000-000000000002";
const agentB = "00000000-0000-0000-0000-000000000003";
const outsider = "00000000-0000-0000-0000-000000000004";

async function asUser(id: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${id}', false); set role authenticated;`);
}
const count = async (sql: string) => (await db.query<{ n: number }>(`select count(*)::int n from (${sql}) q`)).rows[0].n;
const quote = (by: string) => `insert into telecom_quotes(province, mode, customer_email, document, created_by) values ('ON','bell','c@x.test','{}','${by}') returning id`;

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users(id uuid primary key);
    create table leadgen_users(id uuid primary key references auth.users(id), role text, active boolean default true);
    create function leadgen_user_role(uid uuid) returns text language sql stable security definer set search_path = public as $$ select role from leadgen_users where id=uid and active limit 1 $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${admin}'),('${agentA}'),('${agentB}'),('${outsider}');
    insert into leadgen_users values ('${admin}','admin'),('${agentA}','agent'),('${agentB}','agent'),('${outsider}','agent');`);
  await db.exec(foundation);
  await db.exec(migration);
  await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    grant usage on all sequences in schema public to authenticated, service_role;
    insert into telecom_access(user_id) values ('${agentA}'), ('${agentB}');`);
}, 30000);
beforeEach(async () => { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)"); });
afterAll(async () => { await db.close(); });

describe("telecom_quotes", () => {
  it("generates unique WQ references and scopes agents to their own quotes", async () => {
    await asUser(agentA); const a = (await db.query<{ id: string }>(quote(agentA))).rows[0].id;
    await asUser(agentB); await db.exec(quote(agentB));
    await asUser(agentA); expect(await count("select * from telecom_quotes")).toBe(1);
    await asUser(admin); expect(await count("select * from telecom_quotes")).toBe(2);
    expect((await db.query<{ ref: string }>(`select ref from telecom_quotes where id='${a}'`)).rows[0].ref).toMatch(/^WQ-\d{4}-\d{6}$/);
    await asUser(outsider); expect(await count("select * from telecom_quotes")).toBe(0);
  });
  it("an agent cannot create a quote for someone else or as already sent", async () => {
    await asUser(agentA);
    await expect(db.exec(quote(agentB))).rejects.toThrow();
    await expect(db.exec(`insert into telecom_quotes(province, mode, customer_email, document, created_by, status, sent_at) values ('ON','bell','c@x.test','{}','${agentA}','sent', now())`)).rejects.toThrow();
  });
  it("rejects a non-draft status without a sent date and unknown provinces", async () => {
    await db.exec("reset role");
    await expect(db.exec(`insert into telecom_quotes(province, mode, customer_email, document, created_by, status) values ('ON','bell','c@x.test','{}','${admin}','sent')`)).rejects.toThrow();
    await expect(db.exec(`insert into telecom_quotes(province, mode, customer_email, document, created_by) values ('MB','bell','c@x.test','{}','${admin}')`)).rejects.toThrow();
  });
});

describe("telecom_referrals", () => {
  const referral = (by: string, quoteId: string, extra = "") =>
    `insert into telecom_referrals(provider, quote_id, draft, created_by, status ${extra ? "," + extra.split("|")[0] : ""}) values ('bell','${quoteId}','{}','${by}','pending_approval' ${extra ? "," + extra.split("|")[1] : ""}) returning id`;
  let q: string;
  beforeAll(async () => { await db.exec("reset role"); q = (await db.query<{ id: string }>(quote(admin))).rows[0].id; });

  it("agents can submit for approval but cannot self-approve or send", async () => {
    await asUser(agentA);
    const id = (await db.query<{ id: string }>(referral(agentA, q))).rows[0].id;
    await expect(db.exec(`update telecom_referrals set status='approved', approved_by='${agentA}', approved_at=now(), consent_recorded_at=now() where id='${id}'`)).rejects.toThrow();
    await expect(db.exec(referral(agentA, q, "approved_by|'" + agentA + "'"))).rejects.toThrow();
    await asUser(agentB); expect(await count("select * from telecom_referrals")).toBe(0);
    await asUser(agentA); expect(await count("select * from telecom_referrals")).toBe(1);
  });
  it("approval requires consent and an approver; sending requires a sent date", async () => {
    await db.exec("reset role");
    const id = (await db.query<{ id: string }>(referral(admin, q))).rows[0].id;
    await expect(db.exec(`update telecom_referrals set status='approved', approved_by='${admin}', approved_at=now() where id='${id}'`)).rejects.toThrow(); // no consent
    await db.exec(`update telecom_referrals set status='approved', approved_by='${admin}', approved_at=now(), consent_recorded_at=now() where id='${id}'`);
    await expect(db.exec(`update telecom_referrals set status='sent' where id='${id}'`)).rejects.toThrow(); // no sent_at
    await db.exec(`update telecom_referrals set status='sent', sent_at=now(), sent_by='${admin}', submitted_on='2026-12-16' where id='${id}'`);
  });
  it("milestones must be recorded in date order", async () => {
    await db.exec("reset role");
    const id = (await db.query<{ id: string }>(`select id from telecom_referrals where status='sent' limit 1`)).rows[0].id;
    await expect(db.exec(`update telecom_referrals set installed_on='2026-12-20' where id='${id}'`)).rejects.toThrow(); // before sale confirmation
    await expect(db.exec(`update telecom_referrals set sale_confirmed_on='2026-12-15' where id='${id}'`)).rejects.toThrow(); // before submission
    await db.exec(`update telecom_referrals set sale_confirmed_on='2026-12-18', installed_on='2026-12-22', commission_paid_on='2027-01-10' where id='${id}'`);
  });
  it("blocks duplicate keys across referrals", async () => {
    await db.exec("reset role");
    const ids = (await db.query<{ id: string }>(`select id from telecom_referrals limit 2`)).rows.map((r) => r.id);
    await db.exec(`insert into telecom_referral_keys values ('bell|phone|4165550100','${ids[0]}')`);
    await expect(db.exec(`insert into telecom_referral_keys values ('bell|phone|4165550100','${ids[1]}')`)).rejects.toThrow();
  });
  it("users without telecom access see nothing", async () => {
    await asUser(outsider); expect(await count("select * from telecom_referrals")).toBe(0);
  });
});
