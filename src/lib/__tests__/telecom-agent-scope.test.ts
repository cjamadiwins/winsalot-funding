import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { vi } from "vitest";

vi.mock("server-only", () => ({}));
import { loadProviderStats, statsScopeFor } from "@/lib/telecom/stats";

// Records every filter applied to each table so we can assert agent scoping.
function fakeDb(log: Array<{ table: string; eq: Record<string, unknown> }>) {
  const from = (table: string) => {
    const entry = { table, eq: {} as Record<string, unknown> };
    log.push(entry);
    const q: Record<string, unknown> = {};
    const chain = () => q;
    q.select = chain; q.in = chain;
    q.eq = (c: string, v: unknown) => { entry.eq[c] = v; return q; };
    q.then = (res: (v: unknown) => unknown) => res(table === "telecom_campaign_links" ? { data: [{ campaign_id: "c1" }], error: null } : { count: 3, error: null });
    return q;
  };
  return { from } as never;
}

describe("agent statistics scope", () => {
  it("admins get company-wide totals (no owner filter)", async () => {
    const log: Array<{ table: string; eq: Record<string, unknown> }> = [];
    await loadProviderStats(fakeDb(log), "bell", statsScopeFor({ level: "admin", user: { id: "a" } }));
    expect(log.filter((l) => l.eq.created_by || l.eq.assigned_agent_id)).toHaveLength(0);
  });
  it("agents are limited to their own quotes, referrals and assigned leads", async () => {
    const log: Array<{ table: string; eq: Record<string, unknown> }> = [];
    await loadProviderStats(fakeDb(log), "bell", statsScopeFor({ level: "agent", user: { id: "agent-1" } }));
    const q = log.filter((l) => l.table === "telecom_quotes");
    expect(q.length).toBe(2);
    for (const l of q) expect(l.eq.created_by).toBe("agent-1");
    expect(log.find((l) => l.table === "telecom_referrals")!.eq.created_by).toBe("agent-1");
    expect(log.find((l) => l.table === "leadgen_leads")!.eq.assigned_agent_id).toBe("agent-1");
  });
  it("pages pass the scope and expose no commission data to agents", () => {
    for (const f of ["bell", "rogers", "sales", "call-lists"]) {
      const s = readFileSync(`src/app/telecom/${f}/page.tsx`, "utf8");
      expect(s).toMatch(/statsScopeFor\(access\)|scope/);
      expect(s).not.toMatch(/telecom_commission/);
    }
    expect(readFileSync("src/app/telecom/sales/page.tsx", "utf8")).toMatch(/eq\("submitted_by", scope\.agentId\)/);
  });
});

describe("telecom_settings is admin-only at the database", () => {
  const foundation = readFileSync("supabase/migrations/20261216000000_telecom_foundation.sql", "utf8");
  const migration = readFileSync("supabase/migrations/20261217040000_telecom_settings_admin_only.sql", "utf8");
  const db = new PGlite();
  const admin = "00000000-0000-0000-0000-000000000001";
  const agent = "00000000-0000-0000-0000-000000000002";
  const asUser = (id: string) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${id}', false); set role authenticated;`);
  const n = async () => (await db.query<{ n: number }>("select count(*)::int n from telecom_settings")).rows[0].n;
  beforeAll(async () => {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table auth.users(id uuid primary key);
      create table leadgen_users(id uuid primary key references auth.users(id), role text, active boolean default true);
      create function leadgen_user_role(uid uuid) returns text language sql stable security definer set search_path = public as $$ select role from leadgen_users where id=uid and active limit 1 $$;
      grant usage on schema auth to anon, authenticated, service_role;
      insert into auth.users values ('${admin}'),('${agent}');
      insert into leadgen_users values ('${admin}','admin'),('${agent}','agent');`);
    await db.exec(foundation);
    await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role; insert into telecom_access(user_id) values ('${agent}');`);
  }, 30000);
  afterAll(async () => { await db.close(); });
  it("agent could read before the migration, cannot after; admin still can", async () => {
    await asUser(agent); expect(await n()).toBe(1);
    await db.exec("reset role"); await db.exec(migration);
    await asUser(agent); expect(await n()).toBe(0);
    await asUser(admin); expect(await n()).toBe(1);
    await expect(db.exec("update telecom_settings set partner_name='x'")).resolves.toBeDefined();
    await asUser(agent);
    await db.exec("update telecom_settings set partner_name='y'");
    await asUser(admin);
    expect((await db.query<{ partner_name: string }>("select partner_name from telecom_settings")).rows[0].partner_name).not.toBe("y");
  });
});
