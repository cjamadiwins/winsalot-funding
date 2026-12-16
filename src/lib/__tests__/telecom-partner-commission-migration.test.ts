import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

// Real-RLS check on a local in-memory Postgres. Nothing touches a real database.
const sql = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const agent = "00000000-0000-0000-0000-000000000002";
const client = "00000000-0000-0000-0000-000000000003";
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
    insert into auth.users values ('${admin}'),('${agent}'),('${client}');
    insert into leadgen_users values ('${admin}','admin'),('${agent}','agent'),('${client}','client');`);
  for (const f of ["20261216000000_telecom_foundation.sql", "20261216000100_telecom_quotes_referrals.sql", "20261216000200_telecom_partner_and_commissions.sql"]) await db.exec(sql(f));
  await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    insert into telecom_access(user_id) values ('${agent}');
    insert into telecom_commission_sales(provider, status, confirmed_on) values ('bell','confirmed','2026-12-05');
    insert into telecom_commission_payments(provider, received_on, for_month, amount_cents) values ('bell','2027-01-05','2026-12',7500);`);
}, 30000);
beforeEach(async () => { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)"); });
afterAll(async () => { await db.close(); });

describe("partner contact", () => {
  it("seeds Sarsh Solutions and the Bell recipient, with NO Rogers recipient", async () => {
    const r = (await db.query<{ partner_company: string; partner_email_bell: string; partner_email_rogers: string | null }>("select * from telecom_settings")).rows[0];
    expect(r.partner_company).toBe("Sarsh Solutions");
    expect(r.partner_email_bell).toBe("harsimran@sarshsolutions.ca");
    expect(r.partner_email_rogers).toBeNull();
  });
});

describe("commission tables are admin-only", () => {
  const tables = ["telecom_commission_settings", "telecom_commission_sales", "telecom_commission_payments"];
  it("admin reads all three; agents and clients read nothing", async () => {
    await asUser(admin);
    for (const t of tables) expect(await count(`select * from ${t}`)).toBeGreaterThan(0);
    await asUser(agent);
    for (const t of tables) expect(await count(`select * from ${t}`)).toBe(0);
    await asUser(client);
    for (const t of tables) expect(await count(`select * from ${t}`)).toBe(0);
  });
  it("agents cannot write to them", async () => {
    await asUser(agent);
    await expect(db.exec("insert into telecom_commission_sales(provider, status, confirmed_on) values ('bell','confirmed','2026-12-06')")).rejects.toThrow();
    await expect(db.exec("insert into telecom_commission_payments(provider, received_on, for_month, amount_cents) values ('bell','2027-01-06','2026-12',1)")).rejects.toThrow();
    await db.exec("update telecom_commission_settings set base_cents = 1");
    await asUser(admin);
    expect(await count("select * from telecom_commission_settings where base_cents = 7500")).toBe(1);
  });
  it("seeds Bell unconfirmed and no Rogers structure", async () => {
    await asUser(admin);
    const rows = (await db.query<{ provider: string; confirmed_by_partner: boolean; base_cents: number }>("select * from telecom_commission_settings")).rows;
    expect(rows).toEqual([expect.objectContaining({ provider: "bell", confirmed_by_partner: false, base_cents: 7500 })]);
  });
  it("admin can cancel a sale but never delete one; payments are append-only", async () => {
    await asUser(admin);
    await db.exec("update telecom_commission_sales set status='cancelled', cancelled_on='2026-12-20'");
    await db.exec("delete from telecom_commission_sales");
    expect(await count("select * from telecom_commission_sales")).toBe(1);
    await db.exec("update telecom_commission_payments set amount_cents = 1");
    await db.exec("delete from telecom_commission_payments");
    expect(await count("select * from telecom_commission_payments where amount_cents = 7500")).toBe(1);
    await expect(db.exec("update telecom_commission_sales set status='confirmed', confirmed_on=null")).rejects.toThrow();
  });
  it("accepts a negative chargeback payment but not a zero or malformed one", async () => {
    await asUser(admin);
    await db.exec("insert into telecom_commission_payments(provider, received_on, for_month, amount_cents) values ('bell','2027-02-01','2026-12',-7500)");
    await expect(db.exec("insert into telecom_commission_payments(provider, received_on, for_month, amount_cents) values ('bell','2027-02-01','2026-12',0)")).rejects.toThrow();
    await expect(db.exec("insert into telecom_commission_payments(provider, received_on, for_month, amount_cents) values ('bell','2027-02-01','2026-13',5)")).rejects.toThrow();
  });
});
