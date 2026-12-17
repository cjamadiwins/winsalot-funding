import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "../../proxy";

const req = (host: string, path: string) => new NextRequest(`https://${host}${path}`, { headers: { host } });
const saved = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };

// No Supabase env -> the gate redirects unauthenticated requests to login
// without any network call, so routing can be asserted in isolation.
beforeEach(() => { delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; });
afterEach(() => {
  if (saved.url) process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
  if (saved.key) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = saved.key;
});

describe("/telecom routing", () => {
  it("is covered by the proxy matcher", () => {
    expect(config.matcher).toContain("/telecom/:path*");
  });
  it("sends the Growth CRM host away from /telecom", async () => {
    const res = await proxy(req("growth.winsalotcorp.com", "/telecom/bell"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/");
  });
  it("requires a Lead Gen session on the Lead Gen host", async () => {
    const res = await proxy(req("leads.winsalotcorp.com", "/telecom"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/leadgen/login");
  });
  it("leaves existing routes unchanged", async () => {
    const lead = await proxy(req("leads.winsalotcorp.com", "/leadgen/admin"));
    expect(new URL(lead.headers.get("location")!).pathname).toBe("/leadgen/login");
    const growth = await proxy(req("growth.winsalotcorp.com", "/admin/crm"));
    expect(new URL(growth.headers.get("location")!).pathname).toBe("/admin/login");
  });
});
