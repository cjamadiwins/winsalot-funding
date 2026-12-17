import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

// Real-RLS check of the orders migration on a local in-memory Postgres.
// Nothing here touches any real database.
const foundation = readFileSync("supabase/migrations/20261216000000_telecom_foundation.sql", "utf8");
const quotes = readFileSync("supabase/migrations/20261216000100_telecom_quotes_referrals.sql", "utf8");
const migration = readFileSync("supabase/migrations/20261217010000_telecom_orders.sql", "utf8");
const notifications = readFileSync("supabase/migrations/20261217020000_telecom_orders_notifications.sql", "utf8");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const agentA = "00000000-0000-0000-0000-000000000002";
const agentB = "00000000-0000-0000-0000-000000000003";
const outsider = "00000000-0000-0000-0000-000000000004";

async function asUser(id: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${id}', false); set role authenticated;`);
}
const count = async (sql: string) => (await db.query<{ n: number }>(`select count(*)::int n from (${sql}) q`)).rows[0].n;
let quoteId = "";
const order = (by: string, extra = "") => `insert into telecom_orders(provider, quote_id, customer_email, details, snapshot, submitted_by${extra ? ", " + extra.split("=")[0] : ""}) values ('bell','${quoteId}','c@x.test','{}','{}','${by}'${extra ? ", " + extra.split("=")[1] : ""}) returning id`;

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
  await db.exec(quotes);
  await db.exec(migration);
  await db.exec(notifications);
  await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    grant usage on all sequences in schema public to authenticated, service_role;
    insert into telecom_access(user_id) values ('${agentA}'), ('${agentB}');`);
  quoteId = (await db.query<{ id: string }>(`insert into telecom_quotes(province, mode, customer_email, document, created_by) values ('ON','bell','c@x.test','{}','${agentA}') returning id`)).rows[0].id;
}, 30000);
beforeEach(async () => { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)"); });
afterAll(async () => { await db.close(); });

describe("telecom_orders", () => {
  it("generates a unique ORD- reference and defaults to Order Submitted", async () => {
    const a = (await db.query<{ id: string }>(order(agentA))).rows[0].id;
    const b = (await db.query<{ id: string }>(order(agentA))).rows[0].id;
    const rows = (await db.query<{ ref: string; status: string }>(`select ref, status from telecom_orders where id in ('${a}','${b}')`)).rows;
    expect(new Set(rows.map((r) => r.ref)).size).toBe(2);
    expect(rows.every((r) => /^ORD-\d{4}-\d{6}$/.test(r.ref) && r.status === "order_submitted")).toBe(true);
  });
  it("rejects an unknown status and a cancelled order with no reason", async () => {
    await expect(db.exec(`update telecom_orders set status = 'bogus'`)).rejects.toThrow();
    await expect(db.exec(`update telecom_orders set status = 'order_cancelled'`)).rejects.toThrow();
  });
  it("agents see and create only their own orders, as order_submitted, never forwarded", async () => {
    await asUser(agentB);
    expect(await count("select 1 from telecom_orders")).toBe(0);
    await db.exec(order(agentB));
    expect(await count("select 1 from telecom_orders")).toBe(1);
    await expect(db.exec(order(agentA))).rejects.toThrow();
    await expect(db.exec(order(agentB, `status='service_activated'`))).rejects.toThrow();
    await asUser(agentA);
    expect(await count("select 1 from telecom_orders")).toBeGreaterThanOrEqual(2);
    expect(await count(`select 1 from telecom_orders where submitted_by = '${agentB}'`)).toBe(0);
  });
  it("agents cannot update orders (status changes come from the server)", async () => {
    await asUser(agentA);
    await db.exec(`update telecom_orders set status = 'service_activated'`);
    await db.exec("reset role");
    expect(await count(`select 1 from telecom_orders where status = 'service_activated'`)).toBe(0);
  });
  it("an agent without telecom access and anon see nothing", async () => {
    await asUser(outsider);
    expect(await count("select 1 from telecom_orders")).toBe(0);
    await expect(db.exec(order(outsider))).rejects.toThrow();
  });
  it("admin sees everything", async () => {
    await asUser(admin);
    expect(await count("select 1 from telecom_orders")).toBeGreaterThanOrEqual(3);
  });
});

describe("telecom_order_keys and telecom_order_events", () => {
  it("duplicate keys are unique and agents cannot read them", async () => {
    const id = (await db.query<{ id: string }>(order(agentA))).rows[0].id;
    await db.exec(`insert into telecom_order_keys values ('bell|quote|x','${id}')`);
    await expect(db.exec(`insert into telecom_order_keys values ('bell|quote|x','${id}')`)).rejects.toThrow();
    await asUser(agentA);
    expect(await count("select 1 from telecom_order_keys")).toBe(0);
  });
  it("events are append-only for admins and readable by the owning agent only", async () => {
    const id = (await db.query<{ id: string }>(order(agentA))).rows[0].id;
    await db.exec(`insert into telecom_order_events(order_id, status) values ('${id}','order_submitted')`);
    await asUser(agentA);
    expect(await count(`select 1 from telecom_order_events where order_id = '${id}'`)).toBe(1);
    await asUser(agentB);
    expect(await count(`select 1 from telecom_order_events where order_id = '${id}'`)).toBe(0);
    await asUser(admin);
    await db.exec(`update telecom_order_events set note = 'x'`);
    await db.exec(`delete from telecom_order_events`);
    await db.exec("reset role");
    expect(await count("select 1 from telecom_order_events")).toBe(1);
  });
  it("does not reference any commission table", () => {
    expect(migration).not.toMatch(/telecom_commission/);
  });
});

describe("migration 6: notification tracking and test orders", () => {
  it("is additive: existing rows default to real orders and nothing else changes", async () => {
    const id = (await db.query<{ id: string }>(order(agentA))).rows[0].id;
    const r = (await db.query<{ is_test: boolean; forward_error: string | null; admin_notified_at: string | null }>(`select is_test, forward_error, admin_notified_at from telecom_orders where id='${id}'`)).rows[0];
    expect(r).toEqual({ is_test: false, forward_error: null, admin_notified_at: null });
    expect(notifications).not.toMatch(/drop |delete from|truncate|alter policy|create policy/i);
    expect(notifications).not.toMatch(/telecom_commission/);
  });
  it("is idempotent when re-run", async () => {
    await db.exec(notifications);
  });
  it("agents still cannot read other agents' orders or update any order", async () => {
    await asUser(agentB);
    expect(await count(`select 1 from telecom_orders where submitted_by = '${agentA}'`)).toBe(0);
    await db.exec("update telecom_orders set is_test = true");
    await db.exec("reset role");
    expect(await count("select 1 from telecom_orders where is_test")).toBe(0);
  });
});
