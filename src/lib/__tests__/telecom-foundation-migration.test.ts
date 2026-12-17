import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

// Real-RLS check of the Phase 1 telecom migration against a local in-memory
// Postgres. Nothing here touches any real database.
const migration = readFileSync("supabase/migrations/20261216000000_telecom_foundation.sql", "utf8");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const agentOn = "00000000-0000-0000-0000-000000000002";
const agentOff = "00000000-0000-0000-0000-000000000003";
const client = "00000000-0000-0000-0000-000000000004";
const agentInactive = "00000000-0000-0000-0000-000000000005";

async function asUser(id: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${id}', false); set role authenticated;`);
}
const count = async (sql: string) => (await db.query<{ n: number }>(`select count(*)::int n from (${sql}) q`)).rows[0].n;

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users(id uuid primary key);
    create table leadgen_users(id uuid primary key references auth.users(id), role text, active boolean default true);
    create function leadgen_user_role(uid uuid) returns text language sql stable security definer set search_path = public as $$ select role from leadgen_users where id=uid and active limit 1 $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('${admin}'),('${agentOn}'),('${agentOff}'),('${client}'),('${agentInactive}');
    insert into leadgen_users values ('${admin}','admin'),('${agentOn}','agent'),('${agentOff}','agent'),('${client}','client'),('${agentInactive}','agent');`);
  await db.exec(migration);
  await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    insert into telecom_access(user_id, active) values ('${agentOn}', true), ('${agentInactive}', false);`);
}, 30000);
beforeEach(async () => { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)"); });
afterAll(async () => { await db.close(); });

describe("telecom_user_level", () => {
  it("resolves admin, granted agent, and denies everyone else", async () => {
    const lvl = async (id: string) => (await db.query<{ l: string | null }>(`select telecom_user_level('${id}') l`)).rows[0].l;
    expect(await lvl(admin)).toBe("admin");
    expect(await lvl(agentOn)).toBe("agent");
    expect(await lvl(agentOff)).toBeNull();
    expect(await lvl(agentInactive)).toBeNull();
    expect(await lvl(client)).toBeNull();
  });
});

describe("telecom_access RLS", () => {
  it("admin sees all rows; an agent sees only their own; ungranted users and clients see none", async () => {
    await asUser(admin); expect(await count("select * from telecom_access")).toBe(2);
    await asUser(agentOn); expect(await count("select * from telecom_access")).toBe(1);
    await asUser(agentOff); expect(await count("select * from telecom_access")).toBe(0);
    await asUser(client); expect(await count("select * from telecom_access")).toBe(0);
  });
  it("agents cannot grant themselves or anyone access", async () => {
    await asUser(agentOff);
    await expect(db.exec(`insert into telecom_access(user_id) values ('${agentOff}')`)).rejects.toThrow();
    await asUser(agentOn);
    await expect(db.exec(`update telecom_access set active = true where user_id = '${agentInactive}'`)).resolves.not.toThrow();
    expect(await count(`select * from telecom_access where user_id='${agentInactive}' and active`)).toBe(0);
  });
  it("admin can grant access", async () => {
    await asUser(admin);
    await db.exec(`insert into telecom_access(user_id, granted_by) values ('${agentOff}', '${admin}')`);
    expect(await count("select * from telecom_access")).toBe(3);
    await db.exec(`reset role; delete from telecom_access where user_id='${agentOff}'`);
  });
});

describe("telecom_settings RLS", () => {
  it("starts as one row with the partner name and no assumed contact details", async () => {
    const r = (await db.query<{ partner_name: string; partner_email: string | null; quote_validity_days: number | null }>("select * from telecom_settings")).rows;
    expect(r).toHaveLength(1);
    expect(r[0].partner_name).toBe("Harsimran Singh");
    expect(r[0].partner_email).toBeNull();
    expect(r[0].quote_validity_days).toBeNull();
  });
  it("telecom users can read, only admin can write, others see nothing", async () => {
    await asUser(agentOn); expect(await count("select * from telecom_settings")).toBe(1);
    await db.exec("update telecom_settings set partner_email = 'x@example.com'");
    await asUser(admin);
    expect(await count("select * from telecom_settings where partner_email is not null")).toBe(0);
    await db.exec("update telecom_settings set partner_email = 'p@example.com'");
    expect(await count("select * from telecom_settings where partner_email = 'p@example.com'")).toBe(1);
    await asUser(agentOff); expect(await count("select * from telecom_settings")).toBe(0);
    await asUser(client); expect(await count("select * from telecom_settings")).toBe(0);
  });
});

describe("telecom_audit_log", () => {
  it("telecom users can append as themselves, only admin reads, and nobody can edit or delete", async () => {
    await asUser(agentOn);
    await db.exec(`insert into telecom_audit_log(actor_id, entity_type, action) values ('${agentOn}', 'quote', 'created')`);
    await expect(db.exec(`insert into telecom_audit_log(actor_id, entity_type, action) values ('${admin}', 'quote', 'spoofed')`)).rejects.toThrow();
    expect(await count("select * from telecom_audit_log")).toBe(0);
    await asUser(admin);
    expect(await count("select * from telecom_audit_log")).toBe(1);
    // No update/delete policy exists, so RLS matches zero rows for admin...
    await db.exec("update telecom_audit_log set action = 'x'");
    await db.exec("delete from telecom_audit_log");
    expect(await count("select * from telecom_audit_log where action = 'created'")).toBe(1);
    // ...and the trigger blocks even roles that bypass RLS.
    await db.exec("reset role");
    await expect(db.exec("update telecom_audit_log set action = 'x'")).rejects.toThrow(/append-only/);
    await expect(db.exec("delete from telecom_audit_log")).rejects.toThrow(/append-only/);
  });
  it("clients and ungranted agents cannot write", async () => {
    await asUser(client);
    await expect(db.exec(`insert into telecom_audit_log(actor_id, entity_type, action) values ('${client}', 'q', 'a')`)).rejects.toThrow();
    await asUser(agentOff);
    await expect(db.exec(`insert into telecom_audit_log(actor_id, entity_type, action) values ('${agentOff}', 'q', 'a')`)).rejects.toThrow();
  });
});
