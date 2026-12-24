# Channeliam Audience Intelligence — Security Plan

_Status (2026-12-19): approved and **implemented in migrations 0001–0012**. All are applied to production (0005–0012 on 2026-12-19). Supabase advisors after the push: 0 errors (see DATABASE_IMPLEMENTATION_REPORT.md §4). Authentication is email/password only (no Google OAuth), with invitation-only sign-up, email verification, password reset, and MFA for owners and admins. Applies to the dedicated Supabase project. Table names refer to [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)._

## 1. Threat model (what we protect, from whom)

| Asset | Why it matters | Main threats |
|---|---|---|
| Profiles of real people (names, roles, companies, social handles, comments) | Personal data under India's DPDP Act 2023 and GCC privacy laws; reputational risk for Channeliam | Cross-workspace leakage, over-broad access, scraping by an authenticated user, retention beyond purpose |
| Verification decisions and CRM approvals | Drive who Channeliam contacts | Bypassing "human verified before CRM", forging reviewer identity, tampering with history |
| OAuth tokens (YouTube, Meta) and API keys (Gemini, CRM) | Access to Channeliam's channels/pages and paid quotas | Exposure in the browser bundle, logs or database reads |
| Audit trail | Accountability | Deletion or editing by insiders |

Principles: **deny by default**, **least privilege**, **server-side enforcement of every business rule**, **no secret in the browser**, **append-only history**.

## 2. Authentication (Supabase Auth)

| Topic | Proposal |
|---|---|
| Sign-up | **Disabled publicly.** Users join only through an invitation (`workspace_invitations` + `invite-member` Edge Function, which calls `auth.admin.inviteUserByEmail`) |
| Sign-in method | Google Workspace SSO (OAuth) restricted to Channeliam's domain, with email magic link as a fallback for invited external reviewers _(approval D1)_ |
| Passwords | Not used if SSO + magic link are chosen. If enabled: minimum 12 characters, leaked-password protection on |
| MFA | TOTP required for `owner` and `admin`; recommended for `reviewer`. **Enforced in the database since 0004:** `private.is_admin(ws)` / `private.is_owner(ws)` require the role **and** `auth.jwt()->>'aal' = 'aal2'`, so an owner/admin session without MFA has only member rights _(D21 approved)_ |
| Sessions | Default JWT expiry 1 hour with refresh-token rotation and reuse detection; sign-out revokes the refresh token |
| Redirect URLs | Allow-list only the production and staging app origins (no wildcards) |
| Email | Custom SMTP sender on Channeliam's domain (SPF/DKIM/DMARC) for invites and magic links _(approval D19)_ |
| Frontend | `AuthProvider` + route guard; all 13 routes require a session; the active workspace is chosen from the user's memberships |

## 3. Roles and permissions (RBAC)

Roles are **per workspace** (`workspace_members.role`), not global JWT claims. Membership is checked live in the database, so removing a member takes effect immediately rather than after their token expires.

| Capability | owner | admin | analyst | reviewer | viewer |
|---|:-:|:-:|:-:|:-:|:-:|
| Read all workspace intelligence data | ✅ | ✅ | ✅ | ✅ | ✅ |
| Export CSV (client-side, from data they can read) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Mark comment relevant / not relevant | ✅ | ✅ | ✅ | ✅ | ❌ |
| Link / unlink social identities | ✅ | ✅ | ✅ | ❌ | ❌ |
| Edit profile fields (name, designation, company, …) | ✅ | ✅ | ✅ | ✅ | ❌ |
| Add research notes / user-supplied evidence URLs | ✅ | ✅ | ✅ | ✅ | ❌ |
| Request / run / retry research | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Verify** profiles and evidence (approve, reject, uncertain) | ✅ | ✅ | ⚙️ | ✅ | ❌ |
| Create leads, change lead status/priority/assignee, add lead notes | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Approve lead for CRM** / link to CRM contact | ✅ | ✅ | ❌ | ✅ | ❌ |
| Manage content sources | ✅ | ✅ | ✅ | ❌ | ❌ |
| Workspace settings, integrations (connect/disconnect) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Invite / remove members, change roles (not owners) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Change owners, delete workspace | ✅ | ❌ | ❌ | ❌ | ❌ |
| Read audit log | ✅ | ✅ | ❌ | ❌ | ❌ |
| Reset demo data (demo workspace only) | ✅ | ✅ | ❌ | ❌ | ❌ |

⚙️ **Separation of duties** _(D2 approved 2026-12-19)_: analysts may verify, but **never evidence they created or profiles whose evidence they supplied**. This is enforced in `review_profile` / `verify_evidence` (migration 0013) by comparing `auth.uid()` with the evidence's `created_by`; owners, admins and reviewers are not restricted.

**Membership rules (implemented in 0004):** owner/admin rights need an MFA session. Admins manage analyst/reviewer/viewer only; they cannot invite or grant admin, change or remove owners/admins, or change their own role. Only owners grant admin/owner. Only owners change the AI daily limits and the three safety rules (`require_human_verification_before_crm`, `block_auto_merge_by_name`, `block_duplicate_crm_transfer`). A workspace always keeps at least one owner. Workspaces are created server-side only (`create_workspace`, service role).

## 4. Row Level Security

### 4.1 Helper functions (schema `private`, not exposed)

```sql
create function private.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid())
  );
$$;

create function private.has_role(ws uuid, roles public.workspace_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = any (roles)
  );
$$;
```
They are `security definer` so that policies on `workspace_members` don't recurse, have an empty `search_path`, and are executable by `authenticated` only. Policies call them as `(select private.is_member(workspace_id))` so Postgres evaluates them once per statement where possible. `workspace_members (user_id, workspace_id)` is indexed by its primary key and the `(user_id)` index.

### 4.2 Policy matrix

`R` = `private.is_member(workspace_id)`. `W(roles)` = `private.has_role(workspace_id, roles)`. "RPC" = no direct policy; the operation is only possible through a `SECURITY DEFINER` function. "—" = denied to `authenticated` (service role only).

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `user_profiles` | self, or shares a workspace | trigger only | self (name, avatar, title) | — |
| `workspaces` | R | RPC `create_workspace` | W(owner, admin), settings columns only | owner, via RPC |
| `workspace_members` | R | RPC (invite acceptance) | W(owner, admin) via RPC (role rules) | W(owner, admin) via RPC; self may leave |
| `workspace_invitations` | W(owner, admin) | W(owner, admin) | W(owner, admin) (revoke) | — |
| `content_sources` | R | W(owner, admin, analyst) | W(owner, admin, analyst) | W(owner, admin) |
| `social_identities` | R | — (ingestion) | RPC (link/unlink) | — |
| `comments` | R | — (ingestion) | RPC (`set_comment_relevance`) | — |
| `companies` | R | W(owner, admin, analyst) | W(owner, admin, analyst) | W(owner, admin) |
| `person_profiles` | R | — (pipeline) or RPC | W(owner, admin, analyst, reviewer), **editable columns only** (§4.3) | W(owner, admin) via `erase_person` RPC |
| `profile_evidence` | R | RPC (`add_research_note`) / pipeline | RPC (`verify_evidence`) | — |
| `company_leadership_evidence` | R | pipeline | RPC | — |
| `research_notes` | R | RPC | — (append-only) | W(owner, admin) |
| `ai_analyses` | R | — (Edge Functions) | — | — |
| `research_jobs` | R | RPC | — (worker) | — |
| `research_job_events` | R | — (RPC/worker) | — | — |
| `verification_events` | R | — (RPC) | — | — |
| `qualified_leads` | R | RPC (`create_or_get_lead`) | W(owner, admin, analyst, reviewer), **editable columns only** (§4.3) | W(owner, admin) |
| `lead_notes` | R | W(owner, admin, analyst, reviewer) with `author_id = auth.uid()` | — | author or W(owner, admin) |
| `notifications` | `recipient_id = auth.uid()` and R | — | own rows, `read_at` only | own rows |
| `integrations` | R | — (Edge Function) | — (Edge Function) | W(owner, admin) via `disconnect-integration` |
| `ingestion_runs` | R | — | — | — |
| `private.integration_secrets` | — | — | — | — |
| `audit.audit_log` | RPC `get_audit_log` W(owner, admin) | trigger | — | — |

Every table has `alter table … enable row level security` and `force row level security` is **not** used (so `SECURITY DEFINER` functions owned by `postgres` still work). The `anon` role has **no** grants on any table, view or function.

### 4.3 Column-level protection

RLS controls rows, not columns. Workflow columns are protected with column privileges:

```sql
revoke update on public.person_profiles from authenticated;
grant update (full_name, primary_handle, designation, professional_category, company_id,
              company_name_unlinked, industry, location, website, is_business_relevant,
              recommended_priority)
  on public.person_profiles to authenticated;
-- verification_status, verified_by, verified_at, scores, intelligence_summary: RPC / pipeline only

revoke update on public.qualified_leads from authenticated;
grant update (priority, status, assigned_to, suggested_track) on public.qualified_leads to authenticated;
-- crm_* columns: RPC only. A trigger also blocks status = 'Qualified' unless the profile is human_verified.

revoke update on public.workspaces from authenticated;
grant update (name, region_focus, min_business_relevance_for_research, high_priority_opportunity_threshold,
              block_auto_merge_by_name, block_duplicate_crm_transfer, require_human_verification_before_crm,
              email_digest_enabled, verification_alerts_enabled)
  on public.workspaces to authenticated;
```
Each editable profile/lead update writes an `Edited` row to `verification_events` (profiles) or the audit log (leads) through triggers, matching today's `updateProfile` behaviour.

### 4.4 Default-deny privileges (implemented in 0001)

Supabase grants `anon` and `authenticated` everything on new objects in `public` by default, and PostgreSQL grants `EXECUTE` on every new function to `PUBLIC`. Migration 0001 revokes both (the function revoke is database-wide, because a per-schema revoke cannot remove the PUBLIC default; this was found by the 0001 tests). Every table, column and function is then granted explicitly in the migration that creates it, and `supabase/config.jsonc` sets `auto_expose_new_tables: false`. Tests assert that `anon` holds no table privilege and can execute no function in `public` or `private`.

## 5. Secure database functions

Rules for every `SECURITY DEFINER` function:
1. `set search_path = ''`; all objects fully qualified (`public.person_profiles`).
2. First statement resolves the target row's `workspace_id` and checks `private.has_role(...)`; raise `insufficient_privilege` (42501) otherwise.
3. Actor is always `auth.uid()`. No parameter accepts a reviewer, author or approver identity.
4. Validate inputs (enum casts, length limits, `^https?://` for URLs) even though the client validates too.
5. One transaction per business action; locks the affected rows (`select … for update`) to avoid double approval.
6. `revoke execute on function … from public, anon; grant execute … to authenticated;`
7. Audit: row triggers record every change the function makes, with `action = '<function name>'` (from the workflow flag), so no separate entry is needed.
8. Wraps its writes in `private.begin_workflow('<name>')` / `end_workflow()`, the only way to pass the guard triggers (see below).

Implemented helpers (0005, 0012): `private.can_act(ws, roles)` (role in the list, and MFA if the role is owner/admin), `private.assert_member` (one generic "not found" for missing rows and other workspaces' rows), `private.assert_can`, `private.begin_workflow` / `in_workflow`, `private.append_only`, `private.notify_members` (service role and definer functions only).

Business rules enforced in the database (today only in the browser):

| Rule | Where enforced |
|---|---|
| Lead cannot be approved for CRM unless the profile is `human_verified` (always: the setting is fixed on by a check constraint) | `approve_lead_for_crm` + trigger `private.guard_lead` ✅ |
| **AI cannot verify** evidence or profiles | Guard triggers on `profile_evidence`, `person_profiles`, `company_leadership_evidence` need a verification workflow **and** a signed-in user; the service role is refused ✅ |
| **Analysts cannot approve their own evidence** (D2) | `verify_evidence`, `review_profile` ✅ |
| CRM approval is made by the signed-in approver only; the CRM worker may confirm a sync, never approve | `private.guard_lead` ✅ |
| Leads lose Qualified status and pending CRM approval when the profile loses verification | Trigger `private.sync_leads_on_profile_status` ✅ |
| History cannot be rewritten | `private.append_only` on `ai_analyses`, `research_job_events`, `verification_events`, `lead_notes` ✅ |
| Lead scores always come from the profile | Not stored on leads; `v_qualified_leads` joins the profile ✅ |
| Duplicate CRM transfer blocked (when `block_duplicate_crm_transfer`) | `approve_lead_for_crm` flags "Duplicate Detected"; unique `(workspace_id, crm_external_id)` ✅ (+ `crm-sync` against the CRM later) |
| Never auto-merge identities by name (always: fixed on) | Trigger `private.guard_identity_link`: only `link_social_identity` by a signed-in analyst+ can set Confirmed/Manually linked; the pipeline can only suggest `Potential` ✅ |
| Profile can only be `human_verified` via an explicit reviewer action | Column grants + `review_profile` + trigger `private.guard_profile_verification` ✅ |
| "Unknown if unevidenced" — AI never writes a designation as verified | Research worker writes evidence with `awaiting_review`; profile `designation` updates by AI go through evidence only |
| Research only above the relevance threshold | `enqueue_profile_research` checks `min_business_relevance_for_research` unless requested manually by a reviewer/analyst |
| One active research job per profile | Partial unique index + row lock in `private.enqueue_research` ✅ (tested with 5 concurrent sessions) |
| Lead `Qualified` only for verified profiles | Trigger `private.guard_lead` ✅ |
| Approval does not change evidence confidence | `review_profile` (fixed in the frontend already) |

## 6. Workspace isolation (defence in depth)

1. **RLS** on every table keyed by `workspace_id`.
2. **Composite foreign keys** `(workspace_id, x_id)` make cross-workspace references impossible even for the service role.
3. **Edge Functions** that use the service role always receive a `workspace_id`, verify the caller's membership with the caller's JWT first (except cron/queue workers, which read the workspace from the job), and scope every query with `.eq('workspace_id', ws)`.
4. **Storage**: avatar paths are prefixed `"{workspace_id}/…"`; bucket policies check membership of the first path segment.
5. **Realtime** (notifications, research queue): Postgres Changes respect RLS; channels are filtered by `workspace_id` / `recipient_id`.
6. **Tests**: the plain-SQL suite (`supabase/tests/database/`, no pgTAP) creates two workspaces and checks that tables, views and RPCs return nothing or raise for the other workspace, for each role. It also checks that composite foreign keys reject cross-workspace references even from privileged writers ✅.

## 7. Audit logging

| Layer | What | Who can read |
|---|---|---|
| `verification_events` | Every verification decision and profile edit, with note (shown in UI) | Members |
| `research_job_events` | Pipeline steps | Members |
| `ai_analyses` | Every model output, model, prompt version, tokens | Members |
| `audit.audit_log` | Row-level INSERT/UPDATE/DELETE on audited tables (marked in the schema), every `SECURITY DEFINER` RPC call, membership and role changes, integration connect/disconnect, settings changes, exports of more than N rows (logged by the client via RPC) | Owners and admins via `get_audit_log` |

Properties: written by `security definer` trigger `audit.log_change()`; no UPDATE/DELETE grants for anyone except a retention job; stores changed columns only; large free-text fields truncated. Supabase platform logs (Auth, API, Edge Functions) are kept for the plan's retention window; export them to external storage if longer retention is required _(approval D15)_.

## 8. Secret management

| Secret | Where it lives | Who can use it |
|---|---|---|
| Supabase URL + **publishable (anon) key** | Frontend env `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Public by design; useless without a session because of RLS |
| Supabase **service role / secret key** | Injected automatically into Edge Functions only | Edge Functions. **Never** in the repo, frontend, CI logs or `VITE_*` |
| `GEMINI_API_KEY` | Edge Function secret (`supabase secrets set`) | `classify-comments`, `research-profile` |
| `YOUTUBE_API_KEY`, Google OAuth client secret | Edge Function secrets | `youtube-*` functions |
| `META_APP_ID`, `META_APP_SECRET`, webhook verify token | Edge Function secrets | `meta-*` functions |
| Per-workspace OAuth refresh tokens / page tokens | **Supabase Vault** (`vault.secrets`), referenced from `private.integration_secrets` | Edge Functions via a `security definer` getter callable by `service_role` only |
| Cron → Edge Function auth | Vault secret read by the `pg_cron` job; functions verify it | Cron jobs |
| CRM API credentials (later) | Edge Function secret or Vault | `crm-sync` |

Additional rules:
- `.env*` stays git-ignored (already true); `.env.example` lists names only, never values.
- No secret is ever returned by an RPC or written to `ai_analyses.output`, logs or error messages.
- Rotation: API keys yearly or on staff change; OAuth tokens refreshed automatically; `token_expires_at` drives the `Token Expired` integration status.
- Secret scanning (GitHub push protection or gitleaks) in CI.

## 9. Application-level protections

| Risk | Control |
|---|---|
| Unsafe URLs (`javascript:`) | Client: `toSafeExternalUrl` (done). Database: `check (col ~* '^https?://')` on every URL column. |
| CSV formula injection | `exportToCsv` neutralises formula cells (done) |
| SSRF in profile research (fetching user-supplied URLs) | `research-profile` resolves DNS and blocks private, loopback, link-local and metadata IP ranges; `https` only; 5 MB / 10 s limits; no redirects to blocked ranges |
| Prompt injection from comments and web pages into Gemini | Structured output with a strict JSON schema; untrusted text passed as data, never as instructions; model output can only create `awaiting_review` evidence, never verified facts |
| Mass data extraction by an insider | Paginated APIs (max page size 100), rate limiting on search and exports, export logging |
| Webhook spoofing (Meta) | Verify `X-Hub-Signature-256` with the app secret; reject replays older than 5 minutes |
| Abuse of RPCs | Input length limits; per-user rate limits on research enqueueing (AI cost control) |
| Dependencies | `bun audit` / Dependabot; lockfile committed |
| Transport and headers | HTTPS only; host config adds CSP (`connect-src` limited to the Supabase project), `frame-ancestors 'none'`, HSTS, `Referrer-Policy: strict-origin-when-cross-origin` |

## 10. Personal-data compliance (DPDP Act 2023 / GCC)

_Needs legal confirmation (approval D15)._

- **Purpose limitation**: data is collected only from comments on Channeliam's own content and from public professional sources, for business-opportunity identification.
- **Minimisation**: store excerpts and URLs as evidence, not full scraped pages; no special-category data; no private-profile data.
- **Retention**: proposed defaults are unqualified identities/comments 24 months, rejected profiles 6 months, notifications 90 days, ingestion runs 90 days, audit log 24 months. Purges run as `pg_cron` jobs. What is actually applied: [DATA_RETENTION.md](DATA_RETENTION.md).
- **Data-principal requests**: `erase_person(profile_id)` RPC (owner/admin) deletes a person's profile, identities, comments, evidence, notes and lead, and records a tombstone in the audit log without personal data. Commenters without a profile: `erase_identity(identity_id)`. Erased accounts are not imported again (0016).
- **Region**: create the Supabase project in **Mumbai (ap-south-1)** to keep data in India _(approval D18)_.
- **Processors**: Supabase, Google (Gemini), Meta and the email provider need data-processing agreements. Use Gemini's **paid tier**, because free-tier prompts may be used by Google to improve its products _(approval D12)_.
