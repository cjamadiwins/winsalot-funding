# Business Telecom workspace: audit, architecture and plan (for admin approval)

Status: PROPOSAL. No application code or migrations have been written or applied.
Scope: a Business Telecom workspace inside the existing Lead Generation CRM (`leads.winsalotcorp.com`, code in `src/app/leadgen/*`).

## 0. What was inspected, and the limits of this audit

Inspected: `src/proxy.ts`, `src/lib/hosts.ts`, `src/lib/leadgen-auth.ts`, the Lead Gen admin layout and `CrmShell`, migrations `0031`, `0059`, `0130`, `0157`, `20260919120000`, `20261029000000`, `src/lib/leadgen-email.ts`, `dnc-suppression.ts`, `shared-payroll.ts`, `pagination.ts`, and the route and lib inventory.

Not done, and why:
- **No live-database audit.** I have not queried the live Supabase project, so I have not seen real row counts, existing indexes, `EXPLAIN` plans or RLS advisor output. Migrations in the repo are the only schema evidence (migration files 0127, 0129 and 0149 are absent from the sequence, so the repo may not exactly match production).
- **No build or runtime profiling.** `node_modules` is not installed in this session, so I could not run `next build`, measure bundle sizes, or read the bundled Next.js docs that `AGENTS.md` requires (`node_modules/next/dist/docs/`). Next is 16.2.10 with `src/proxy.ts` (the renamed middleware). I will install dependencies and read those docs before writing any code.
- Performance findings below are therefore **static-code findings**, not measurements.

## 1. Findings that change the brief

1. **There is no "shared contact directory".** Leads are per-CRM: `leadgen_leads` (required `client_id`) and `crm_opportunities` (Growth CRM). What *is* shared is Do Not Contact (`crm_dnc_suppressions`, matched on `normalized_phone` / `email`), agent accounts (`leadgen_users`) and call logs (`leadgen_call_logs`). Proposal: a new telecom-side `telecom_accounts` table keyed on normalized phone, with loose links (no FK) to `leadgen_leads` / `crm_opportunities`. This prevents duplicate telecom records and detects overlap with client campaigns without touching those tables.
2. **`/telecom` is not currently reachable or gated.** `proxy.ts`'s matcher covers only `/`, `/admin`, `/agent`, `/subcontractor`, `/leadgen`, `/client`. `/telecom/*` would have no session gate and no host rule. Required: add `/telecom/:path*` to the matcher, serve it only on leadgen hosts (redirect on the Growth CRM host), and gate it with the `sb-leadgen-auth` cookie and `requireLeadgenUser`.
3. **"Campaign owner" cannot be a `leadgen_clients` row.** Every Lead Gen list, client portal, report, monitoring job and payroll view enumerates `leadgen_clients`. Adding "Winsalot Corp." there would leak telecom into existing client campaigns. Proposal: separate `telecom_campaigns` with owner "Winsalot Corp." and partner contact "Harsimran Singh" as data.
4. **Existing incentive ledger does not fit commissions.** `winsalot_agent_incentive_ledger` is weekly-quota shaped (`crm in ('leadgen','cleaning')`, one row per agent per week). Commissions need per-sale, chargeback and tier logic. `winsalot_sales_conversion_bonuses` (+ audit table) is the closer precedent. Proposal: `telecom_agent_incentives` (approved, then payable) that is read by payroll as a `bonus_commission` input, with no change to existing payroll tables or calculations.
5. **Currency mismatch to decide.** Payroll is per-agent currency (`payroll_currency`, mostly NGN for agents). Telecom prices and commissions are CAD. Agent incentives need an explicit currency and conversion rule from you (see questions).
6. **Logos.** The repo has no Bell or Rogers assets. I will not fetch or fabricate brand marks. Until you supply approved files (and confirm brand permission), the UI uses neutral text wordmarks in Bell blue / Rogers red.
7. **Compliance flags (not legal advice).** Telecom cold calling is under CRTC Unsolicited Telecommunications Rules and the National DNCL (the existing Winsalot DNC check is internal only); outbound email falls under CASL; sending customer details to a partner needs recorded consent (PIPEDA). The plan stores consent evidence and checks DNC before any call list entry or email. Please have these confirmed for your use.

## 2. Architecture

**Routes (all under `/telecom`, own layout, leadgen auth):**
`/telecom` (overview), `/telecom/bell`, `/telecom/rogers`, `/telecom/call-lists`, `/telecom/pricing`, `/telecom/quotes` (+ `/new`, `/[id]`, `/[id]/pdf`), `/telecom/submissions`, `/telecom/sales` (pipeline, commissions, reporting), `/telecom/accounts/[id]` (customer profile with "Submit to Harsimran Singh").
Reuse the existing admin and agent layouts' chrome through `CrmShell`, but telecom has its own `layout.tsx` so it adds **no** queries to existing layouts.

**Sidebar:** extend `CrmNavItem` with optional `children` (backward compatible, all existing flat nav unchanged). A collapsible "Business Telecom" group appears in the Lead Gen admin and agent navs and renders the 8 items. Group expand state is client-only; sub-pages are not prefetched (existing `prefetch={false}` convention). Badge counts for telecom are loaded only inside `/telecom`, not in the shared layouts.

**Authorization:** new `telecom_access` table (`user_id`, `level` = `admin | agent`, `active`) so telecom access is granted per person rather than for every Lead Gen agent. `requireTelecomUser/Admin/Agent` wrap `requireLeadgenUser`; clients are always denied. RLS uses a `telecom_user_level(uid)` SECURITY DEFINER function that mirrors `leadgen_user_role`.

**Code layout (isolated, lazy):** `src/lib/telecom/*` (pricing engine, quote calculator, tax, commission engine, DNC/overlap checks), `src/components/telecom/*`. Heavy pieces (quote builder, PDF, comparison table) use `next/dynamic` / route-level code splitting. Server-side pagination uses the existing `pagination.ts` and `RowsPerPagePager`.

**Reused services (no duplicates):** Resend via `leadgen-email.ts` and its webhook, `@react-pdf/renderer` (same pattern as `leadgen-client-report-pdf.tsx`), `leadgen_notifications` + `NotificationBell`, `leadgen_call_logs` + Dialpad tables, `leadgen_attendance`, `crm_dnc_suppressions`, `leadgen_users`.

## 3. Database migrations (new, all additive; nothing existing is altered except where noted)

All tables prefixed `telecom_`, RLS enabled, admin full access, agents scoped to assigned records, service-role for server-only writes. Money is `numeric(12,2)` CAD; every rate, term, credit, tax, fee and expiry is a column, never a constant.

1. `telecom_foundation`: `telecom_access`, `telecom_settings` (partner profile, disclaimer text, quote validity days), `telecom_campaigns` (category, owner, partner contact, provider mode bell/rogers/undecided), `telecom_audit_log` (append-only).
2. `telecom_accounts`: business, contact, phone, `normalized_phone`, email, full service address, province, current provider and bill, source link ids, consent fields. Unique index on active `normalized_phone`; trigram search index.
3. `telecom_campaign_members` (account to campaign, many-to-many, unique pair; assigned agent) and `telecom_call_lists` / `telecom_call_list_items` with DNC and overlap flags.
4. `telecom_catalogue`: `telecom_providers`, `telecom_products` (internet / mobility / landline), `telecom_prices` (province eligibility, term months, credit amount and timing, install fee, effective and expiry dates, `confirmed boolean`, notes), `telecom_bundle_rules`, `telecom_tax_rates` (province). Seed data per your sheet with `confirmed=false` where you flagged (Bell 8 Gbps, Bell AB/BC terms and credits). Quotes block unconfirmed conditions or print them as "to be confirmed".
5. `telecom_quotes`, `telecom_quote_lines`, `telecom_quote_emails` (sent, delivered, opened, accepted, declined, expired), unique `quote_ref` via sequence (e.g. `WQ-2026-000123`), price snapshot at quote time.
6. `telecom_partner_submissions`: unique reference, status (pending approval, approved, sent, delivered, partner responded, rejected), admin approver, consent snapshot, attached quote id, partner response. Partial unique index on (`account_id`, `provider`, `package`) for open statuses to prevent duplicates.
7. `telecom_pipeline`: per-account-per-campaign stage with the 9 stages plus follow-up, cancelled, rejected, unavailable-service; stage history table.
8. `telecom_commission_rules` (provider, product, flat or tier, thresholds; **empty until the partner agreement is confirmed**), `telecom_commissions` (expected, earned, received, chargeback), `telecom_agent_incentives`.
9. Indexes on every FK, status, assigned agent, next follow-up, `quote_ref`, `(provider, status, created_at desc)`; RLS advisor check after each migration.

Nothing is ever applied to production by me without your explicit go-ahead; migrations are first run in a Supabase branch.

## 4. Performance audit (static findings) and mitigations

| Finding | Evidence | Plan |
|---|---|---|
| Lead Gen admin layout runs 5 Supabase queries on every navigation (notifications, pending leave, chat unread, monitoring, conversions) | `src/app/leadgen/admin/(dashboard)/layout.tsx` | Add **zero** telecom queries here. Telecom counts load only inside `/telecom`. Not changing existing behaviour. |
| ~97 `select("*")` calls across the Lead Gen app | grep count | Out of scope to refactor now; telecom uses explicit column lists only. Listed for a separate cleanup. |
| Very little code splitting (about 10 files use `dynamic`/`Suspense`) | grep count | Telecom routes and heavy components lazy-loaded; no telecom imports from existing pages. |
| `ScriptDockProvider` wraps the whole admin layout | layout file | Telecom layout does not mount it unless telecom scripts need it. |
| `outputFileTracingIncludes: {"/**": ["./*.csv"]}` bundles every root CSV (about 2.5 MB of exports plus 1 MB HubSpot) into every serverless function | `next.config.ts` | Recommend narrowing to the Dialpad routes that read them; separate low-risk change, needs your OK. Also recommend moving the ~30 campaign CSV/PNG files out of the repo root. |
| Positive findings to reuse | `getCachedAuthUser`, React `cache()` on `requireLeadgenUser`, `prefetch={false}` nav, existing pager | Follow the same patterns. |

Confirm with live data before launch: slow queries, missing indexes, RLS initplan warnings (`get_advisors`, `pg_stat_statements`).

## 5. Quote engine rules

Filter by province (Ontario, Alberta, British Columbia; Quebec excluded and blocked at the data level). Modes: Bell-only, Rogers-only, side-by-side. Lines: internet, N mobile lines, landline. Bundle discounts only from `telecom_bundle_rules` (e.g. Rogers $10 internet discount needing an eligible Rogers mobile plan). Tax per province from `telecom_tax_rates`. Credits are applied only when `confirmed`. Savings vs the current bill are shown only when a bill is entered. Every quote carries: "Subject to service availability, eligibility and final provider approval", and "Winsalot Corp. is not presented as an authorized Bell or Rogers dealer" unless you confirm otherwise. PDF is Winsalot-branded; provider logos only once approved assets are supplied.

## 6. Phased delivery (each phase tested; nothing to production before sign-off)

0. Approval of this document; install deps and read Next docs; Supabase branch.
1. Foundation: proxy rule, auth gates, collapsible nav, empty telecom shell, `telecom_access`, audit log. Existing pages untouched; regression tests for nav and `findActiveNavHref`.
2. Accounts, campaigns, call lists, DNC and overlap checks, call logging, scripts.
3. Pricing catalogue (admin-editable, audited) and seed.
4. Quote builder, calculator unit tests (Vitest, pglite for SQL), PDF, email send and tracking.
5. Partner submission centre with approval and dedupe.
6. Pipeline, commissions, incentives to payroll, reporting.
7. Security review (RLS tests per role), performance pass, staged preview deploy, then production.

## 7. Decisions needed from you

1. Confirm there is no hidden "shared contact directory" I missed; otherwise approve the `telecom_accounts` approach.
2. Who gets telecom access (all Lead Gen agents, or a named list)?
3. Agent incentive currency and rule (CAD commission vs NGN payroll).
4. Provide approved Bell and Rogers logo files and confirmation of brand usage; Harsimran Singh's email and contact details.
5. Seed taxes: OK to seed statutory rates (ON HST 13%, AB GST 5%, BC GST 5% + PST 7%) marked "unverified, admin to confirm"?
6. OK to narrow the CSV file-tracing rule in `next.config.ts`, and to review the live database read-only before Phase 1?
7. Confirmation of CRTC/DNCL, CASL and partner-consent handling by whoever advises Winsalot on compliance.
