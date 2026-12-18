import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { DEFAULT_PROMOTIONS, mapPromotionRow } from "../telecom/promotions";

// Real-RLS check on a local in-memory Postgres. Nothing touches a real database.
const sql = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const agent = "00000000-0000-0000-0000-000000000002";
const noAccess = "00000000-0000-0000-0000-000000000004";
const client = "00000000-0000-0000-0000-000000000003";
const camp = "11111111-1111-1111-1111-111111111111";
async function asUser(id: string) { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${id}', false); set role authenticated;`); }
const count = async (q: string) => (await db.query<{ n: number }>(`select count(*)::int n from (${q}) q`)).rows[0].n;

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users(id uuid primary key);
    create table leadgen_users(id uuid primary key references auth.users(id), role text, active boolean default true);
    create function leadgen_user_role(uid uuid) returns text language sql stable security definer set search_path = public as $$ select role from leadgen_users where id=uid and active limit 1 $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${admin}'),('${agent}'),('${client}'),('${noAccess}');
    insert into leadgen_users values ('${admin}','admin'),('${agent}','agent'),('${client}','client'),('${noAccess}','agent');`);
  for (const f of ["20261216000000_telecom_foundation.sql", "20261216000100_telecom_quotes_referrals.sql", "20261216000200_telecom_partner_and_commissions.sql", "20261217000000_telecom_promotions_and_campaign_links.sql"]) await db.exec(sql(f));
  await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    insert into telecom_access(user_id) values ('${agent}');`);
}, 30000);
beforeEach(async () => { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)"); });
afterAll(async () => { await db.close(); });

describe("telecom_promotions", () => {
  it("seeds only the Rogers CA$600 bill credit, unconfirmed, Ontario only (migration 4)", async () => {
    const rows = (await db.query<Record<string, unknown>>("select * from telecom_promotions")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "rogers", amount_cents: 60000, eligibility_confirmed: false, kind: "bill_credit", provinces: ["ON"] });
    expect(await count("select * from telecom_promotions where provider = 'bell'")).toBe(0);
  });
  it("migration 7 opens that one row to Ontario, Alberta and BC and matches the code default", async () => {
    await db.exec(sql("20261217030000_telecom_rogers_credit_ab_bc.sql"));
    const rows = (await db.query<Record<string, unknown>>("select * from telecom_promotions")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount_cents: 60000, eligibility_confirmed: false, active: true, plan_ids: [], starts_on: null, expires_on: null });
    expect(mapPromotionRow(rows[0])).toMatchObject({ ...DEFAULT_PROMOTIONS[0], provinces: ["ON", "AB", "BC"], eligibilityConfirmed: false, eligibility: expect.any(String) });
    await db.exec(sql("20261217030000_telecom_rogers_credit_ab_bc.sql")); // idempotent
    expect((await db.query<{ provinces: string[] }>("select provinces from telecom_promotions")).rows[0].provinces).toEqual(["ON", "AB", "BC"]);
  });
  it("migration 7 never overrides provinces an admin already chose, and touches no other table", async () => {
    await db.exec("update telecom_promotions set provinces = array['ON','QC']");
    await db.exec(sql("20261217030000_telecom_rogers_credit_ab_bc.sql"));
    expect((await db.query<{ provinces: string[] }>("select provinces from telecom_promotions")).rows[0].provinces).toEqual(["ON", "QC"]);
    expect(sql("20261217030000_telecom_rogers_credit_ab_bc.sql").replace(/^--.*$/gm, "")).not.toMatch(/create |drop |alter |delete |insert |grant |policy/i);
    await db.exec("update telecom_promotions set provinces = array['ON','AB','BC']");
  });
  it("migration 8 adds Saskatchewan and Manitoba, matches the code default, is idempotent and respects admin edits", async () => {
    await db.exec(sql("20261217060000_telecom_saskatchewan_manitoba.sql"));
    const rows = (await db.query<Record<string, unknown>>("select * from telecom_promotions")).rows;
    expect(mapPromotionRow(rows[0])).toMatchObject({ ...DEFAULT_PROMOTIONS[0], eligibilityConfirmed: false, eligibility: expect.any(String) });
    expect(DEFAULT_PROMOTIONS[0].provinces).toEqual(["ON", "AB", "BC", "SK", "MB"]);
    expect(rows[0]).toMatchObject({ amount_cents: 60000, eligibility_confirmed: false, active: true });
    await db.exec(sql("20261217060000_telecom_saskatchewan_manitoba.sql")); // idempotent
    expect((await db.query<{ provinces: string[] }>("select provinces from telecom_promotions")).rows[0].provinces).toEqual(["ON", "AB", "BC", "SK", "MB"]);
    // quote province constraint now admits SK and MB, still rejects others
    const def = (await db.query<{ d: string }>("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'telecom_quotes_province_check'")).rows[0].d;
    for (const c of ["ON", "AB", "BC", "SK", "MB", "QC"]) expect(def).toContain(`'${c}'`);
    await expect(db.exec("update telecom_promotions set provinces = array['XX']")).rejects.toThrow();
    // an admin-edited row is left alone
    await db.exec("update telecom_promotions set provinces = array['ON','QC']");
    await db.exec(sql("20261217060000_telecom_saskatchewan_manitoba.sql"));
    expect((await db.query<{ provinces: string[] }>("select provinces from telecom_promotions")).rows[0].provinces).toEqual(["ON", "QC"]);
    // no destructive statements beyond the two constraint swaps
    expect(sql("20261217060000_telecom_saskatchewan_manitoba.sql").replace(/^--.*$/gm, "")).not.toMatch(/create |delete |insert |grant |policy|drop table|drop column/i);
  });
  it("migration 9 confirms the Rogers credit eligibility, matches the code default, is idempotent and respects admin edits", async () => {
    await db.exec("update telecom_promotions set provinces = array['ON','AB','BC','SK','MB']");
    await db.exec(sql("20261218000000_telecom_rogers_credit_eligibility_confirmed.sql"));
    const row = (await db.query<Record<string, unknown>>("select * from telecom_promotions")).rows[0];
    expect(row).toMatchObject({ eligibility_confirmed: true, active: true, amount_cents: 60000 });
    expect(mapPromotionRow(row)).toMatchObject({ ...DEFAULT_PROMOTIONS[0] });
    expect(DEFAULT_PROMOTIONS[0].eligibilityConfirmed).toBe(true);
    // idempotent, and an admin who later un-confirms is overwritten only while unconfirmed: re-running on a confirmed row changes nothing
    await db.exec("update telecom_promotions set eligibility = 'admin text'");
    await db.exec(sql("20261218000000_telecom_rogers_credit_eligibility_confirmed.sql"));
    expect((await db.query<{ eligibility: string }>("select eligibility from telecom_promotions")).rows[0].eligibility).toBe("admin text");
    expect(sql("20261218000000_telecom_rogers_credit_eligibility_confirmed.sql").replace(/^--.*$/gm, "")).not.toMatch(/create |drop |alter |delete |insert |grant |policy/i);
  });
  it("admin and enabled agents read; others read nothing", async () => {
    await asUser(admin); expect(await count("select * from telecom_promotions")).toBe(1);
    await asUser(agent); expect(await count("select * from telecom_promotions")).toBe(1);
    await asUser(noAccess); expect(await count("select * from telecom_promotions")).toBe(0);
    await asUser(client); expect(await count("select * from telecom_promotions")).toBe(0);
  });
  it("only admins can change promotions", async () => {
    await asUser(agent);
    await expect(db.exec("insert into telecom_promotions(id, provider, name, amount_cents, eligibility) values ('x','rogers','x',1,'x')")).rejects.toThrow();
    await db.exec("update telecom_promotions set amount_cents = 1; delete from telecom_promotions");
    await asUser(admin);
    expect(await count("select * from telecom_promotions where amount_cents = 60000")).toBe(1);
    await db.exec("update telecom_promotions set eligibility_confirmed = true, expires_on = '2027-03-31', provinces = array['ON','AB']");
    expect(await count("select * from telecom_promotions where eligibility_confirmed")).toBe(1);
  });
  it("rejects invalid data (zero amount, bad dates, unknown province, Bell-or-Rogers only)", async () => {
    await asUser(admin);
    const ins = (v: string) => db.exec(`insert into telecom_promotions(id, provider, name, amount_cents, eligibility, ${v})`);
    await expect(db.exec("insert into telecom_promotions(id, provider, name, amount_cents, eligibility) values ('a','rogers','a',0,'e')")).rejects.toThrow();
    await expect(ins("starts_on, expires_on) values ('b','rogers','b',1,'e','2027-02-01','2027-01-01'")).rejects.toThrow();
    await expect(ins("provinces) values ('c','rogers','c',1,'e',array['ZZ']")).rejects.toThrow();
    await expect(db.exec("insert into telecom_promotions(id, provider, name, amount_cents, eligibility) values ('d','telus','d',1,'e')")).rejects.toThrow();
  });
});

describe("telecom_campaign_links", () => {
  it("admin links campaigns; telecom users read; agents cannot write; others see nothing", async () => {
    await asUser(admin);
    await db.exec(`insert into telecom_campaign_links(campaign_id, provider, created_by) values ('${camp}','bell','${admin}')`);
    await asUser(agent);
    expect(await count("select * from telecom_campaign_links")).toBe(1);
    await expect(db.exec(`insert into telecom_campaign_links(campaign_id, provider) values ('22222222-2222-2222-2222-222222222222','rogers')`)).rejects.toThrow();
    await db.exec("delete from telecom_campaign_links");
    await asUser(noAccess); expect(await count("select * from telecom_campaign_links")).toBe(0);
    await asUser(client); expect(await count("select * from telecom_campaign_links")).toBe(0);
    await asUser(admin); expect(await count("select * from telecom_campaign_links")).toBe(1);
  });
  it("one provider per campaign", async () => {
    await asUser(admin);
    await expect(db.exec(`insert into telecom_campaign_links(campaign_id, provider) values ('${camp}','rogers')`)).rejects.toThrow();
  });
});

describe("migration is additive", () => {
  it("creates only telecom_ objects", async () => {
    const text = sql("20261217000000_telecom_promotions_and_campaign_links.sql");
    expect(text).not.toMatch(/\balter table (?!public\.telecom_)/i);
    expect(text).not.toMatch(/\bdrop\b|\btruncate\b|\bdelete from\b/i);
    expect([...text.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]).every((t) => t.startsWith("telecom_"))).toBe(true);
  });
});
