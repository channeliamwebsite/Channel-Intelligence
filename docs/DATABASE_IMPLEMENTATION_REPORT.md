# Database Implementation Report — Audience Intelligence

_Date: 2026-12-19. Project: Channeliam Audience Intelligence (dedicated Supabase project `Channeliam-Intelligence`). No connection to the Channeliam CRM database was made or added._

## 1. Migration status

| Migration | What it adds | Tested locally | Applied to production |
|---|---|---|---|
| 0001 `extensions_and_schemas` | Extensions, schemas, default-deny privileges | ✅ | ✅ (earlier step) |
| 0002 `enums` | 29 enums + `retention_category` | ✅ | ✅ (earlier step) |
| 0003 `identity_and_workspaces` | Users, workspaces (incl. settings), members, invitations, retention | ✅ | ✅ (earlier step) |
| 0004 `rls_helpers_and_policies` | RLS helpers, policies, membership RPCs | ✅ | ✅ (earlier step) |
| **0005** `content_and_audience` | Content sources, social identities, comments, shared workflow helpers | ✅ | **✅ 2026-12-19** |
| **0006** `people_and_companies` | Companies, person profiles, profile evidence, leadership evidence, research notes | ✅ | **✅ 2026-12-19** |
| **0007** `ai_and_research` | AI analyses, research jobs, research job history | ✅ | **✅ 2026-12-19** |
| **0008** `leads_and_verification` | Qualified leads, lead notes, verification history; safety settings fixed on | ✅ | **✅ 2026-12-19** |
| **0009** `notifications_integrations_ops` | Notifications, integration status, secret references, ingestion runs | ✅ | **✅ 2026-12-19** |
| **0010** `audit` | Audit log, change trigger, audit reader, export logging | ✅ | **✅ 2026-12-19** |
| **0011** `views` | 8 read views (all `security_invoker`) | ✅ | **✅ 2026-12-19** |
| **0012** `workflow_functions` | 14 workflow functions (the only way to change workflow state) | ✅ | **✅ 2026-12-19** |
| **0013** `lock_rls_auto_enable` | Removes API access to the platform-created `public.rls_auto_enable()` (advisor warning) | ✅ | **✅ 2026-12-19** |

**Applied to production: 0001–0013** (0013 pushed after a separate approval). After a dry run and the user's approval, 0005–0012 were pushed on 2026-12-19 with `npx supabase db push --yes --remote`. All 8 applied without error, and `supabase migration list --remote` shows local and remote matching for 0001–0012. Migrations 0001–0004 were not modified.

Not yet written (later stages): 0014 read/analytics/search RPCs and demo-reset functions (with the frontend cutover), 0015 queues and cron, 0016 avatar storage, and the demo seed.

## 2. Requested tables → implementation

| Requested | Table(s) |
|---|---|
| Content sources | `content_sources` |
| Social identities | `social_identities` |
| Person profiles | `person_profiles` |
| Profile evidence | `profile_evidence` |
| Profile research history | `research_job_events` (pipeline steps) + `research_notes` (analyst notes) |
| Companies | `companies` |
| Company leadership evidence | `company_leadership_evidence` |
| Company research history | `research_notes` (company target) + `company_leadership_evidence` (observations over time) |
| Comments | `comments` |
| AI analyses | `ai_analyses` |
| Research jobs / research job history | `research_jobs` / `research_job_events` |
| Qualified leads / lead notes | `qualified_leads` / `lead_notes` |
| Verification history | `verification_events` |
| Notifications | `notifications` |
| Integration status | `integrations` (+ `private.integration_secrets`, `ingestion_runs`) |
| Workspace settings | Already in `workspaces` (0003, decision D6) — **not duplicated** |

No new enums were needed: all of them were created in 0002. No existing table or function was duplicated.

## 3. Business rules and where the database enforces them

| Rule | Enforcement | Proven by tests |
|---|---|---|
| AI cannot verify evidence | Guard triggers need a verification workflow **and** a signed-in user; the service role is refused | §5: "AI/service role cannot verify evidence / a profile / leadership evidence", "evidence cannot be created as verified" |
| Analysts cannot approve their own evidence | `verify_evidence`, `review_profile` check `created_by` | §9: "analyst cannot verify evidence they supplied", "…approve/reject a profile with their own evidence", "a different analyst can verify it" |
| Leads require human verification | Trigger `private.guard_lead`; `approve_lead_for_crm`; automatic step-back trigger; setting fixed on | §10: "cannot be Qualified/Converted without a human-verified profile", "CRM approval needs a human-verified profile", "…loses Qualified status and CRM approval" |
| Never auto-merge people by name | Trigger `private.guard_identity_link`; pipeline may only suggest `Potential`; setting fixed on | §5: "the pipeline cannot link an identity…", "two people with the same name stay two profiles"; §10: "duplicate detection does not merge the people" |
| One active research job per profile | Partial unique index + row lock | §8 tests + a 5-session concurrency run (all 5 got the same job; 1 job exists) |
| Workspace isolation across all relationships | RLS on every table, composite `(workspace_id, id)` foreign keys, generic "not found" in functions, `security_invoker` views | §2 (17 tests incl. cross-workspace FK rejection for privileged writers) |
| Workflow changes only through authorised functions | No client write grants on workflow columns; guard triggers + workflow flag; functions check role and MFA | §3 (direct writes refused), §14 (function permissions) |
| Lead scores use the authoritative profile values | Scores are not stored on leads; `v_qualified_leads` joins the profile | §10: "lead scores always come from the profile" |

Other rules: append-only history (verification, research, AI, notes), owner/admin MFA for privileged actions, CRM duplicate flag + unique CRM contact link, daily research limit, verification alerts setting, profile-edit logging, audit trail with erasure that strips personal data.

## 4. Test results (local PostgreSQL 17, `run-db-tests.sh 12 --shim`)

| Suite | Tests | Result |
|---|---|---|
| 0001 extensions and schemas | 15 | all passed |
| 0002 enums | 6 | all passed |
| 0003 identity and workspaces | 24 | all passed |
| 0004 RLS security | 96 | all passed |
| **0012 Audience Intelligence (new)** | **182** | **all passed** |
| **Total** | **323** | **all passed** |

The new suite covers: anon access (7), isolation and cross-workspace rejection (17), role permissions including MFA (24), constraints (13), AI-cannot-verify and no-auto-merge (11), identity resolution (7), comments (5), research jobs and concurrency (13), verification workflow (18), leads and CRM (30), notes and notifications (11), audit (8), erasure (7), function and object permissions (7), and cascade behaviour (4).

Additional checks:
- **Concurrency:** 5 parallel sessions requested research for the same profile at the same moment. All received the same job id, and exactly 1 job exists.
- **Enum parity** (`check-enum-parity.mjs`): all mirrored enums match `src/types`.
- **Advisor-style lint** (local SQL equivalents): 0 unindexed foreign keys (5 missing indexes on 0003 user references were added in 0009), 0 functions with a mutable `search_path`, 0 tables without a primary key, 0 RLS tables without policies, every public view `security_invoker`, `anon` holds no table privilege and can execute no function.
- **Supabase advisors on production (after the push):** 0 errors, 24 warnings, 87 info.
  - 22 warnings say signed-in users can call our `SECURITY DEFINER` workflow and membership functions. This is intended: each one checks membership, role and MFA itself, and none is callable by `anon`.
  - 2 warnings concern `public.rls_auto_enable()`, which is **not part of our migrations**. It was created on the project outside this repository, probably by Supabase's auto-enable-RLS option, and is callable by `anon` and `authenticated`. It is an event-trigger function, so calling it over the API fails. Migration **0013** fixes this. On production the function is owned by `postgres` and granted to PUBLIC, anon, authenticated and service_role. 0013 revokes EXECUTE from PUBLIC, anon and authenticated and keeps the function and its `ensure_rls` event trigger. Tested locally against a copy of the function and trigger: anon and authenticated lose access, and new tables still get RLS. All 323 tests pass with 0013, and the dry run showed it as the only pending migration. **Applied 2026-12-19.** On production the grants are now only `postgres` and `service_role`, `ensure_rls` is still enabled, and the advisors no longer report this function: 0 errors, 22 warnings (the intended signed-in workflow functions), 87 info.
  - Info: 85 "unused index" notices (expected; the new tables are empty) and 2 "RLS enabled, no policy" notices on `audit.audit_log` and `private.integration_secrets` (intended: no client access at all).

One bug was found and fixed during testing: the profile-edit logger built its field list in a way PostgreSQL could not parse. It now uses `array_append`.

## 5. Files

Created:
- `supabase/migrations/20261219000005_content_and_audience.sql`
- `supabase/migrations/20261219000006_people_and_companies.sql`
- `supabase/migrations/20261219000007_ai_and_research.sql`
- `supabase/migrations/20261219000008_leads_and_verification.sql`
- `supabase/migrations/20261219000009_notifications_integrations_ops.sql`
- `supabase/migrations/20261219000010_audit.sql`
- `supabase/migrations/20261219000011_views.sql`
- `supabase/migrations/20261219000012_workflow_functions.sql`
- `supabase/tests/database/0012_audience_intelligence.test.sql`
- `docs/DATABASE_IMPLEMENTATION_REPORT.md` (this file)

Modified:
- `docs/DATABASE_SCHEMA.md`: status, table count, function status, renumbered migration plan (§8), new §9 implementation notes.
- `docs/BACKEND_ARCHITECTURE.md`: status, rollout step 4.
- `docs/SECURITY_PLAN.md`: status, function rules, business-rule table, test description.

Not touched: all frontend code (still in demo mode), `.env.local`, `supabase/config.jsonc`, migrations 0001–0004, the production project.

## 6. Constraints respected

- No Google OAuth work. Authentication stays email/password with invitations, email verification, password reset, and MFA for owners and admins. MFA is enforced in the database through `aal2` for owner/admin actions.
- No YouTube or Meta integration code; `integrations` only records status ("Not Configured").
- No service-role credentials in any file. Secrets are referenced only through Vault (`private.integration_secrets`, service role only).
- Deployment only after an explicit approval (dry run first). No production users, invitations or Auth configuration changes.

## 7. What applying 0005–0012 changed in production (approved and applied 2026-12-19)

In plain terms:
- **Adds 17 new, empty tables** for sources, comments, identities, people, companies, evidence, AI output, research jobs, leads, notes, verification history, notifications, integrations and ingestion runs. Each table is closed to everyone except the members of its own workspace.
- **Adds 8 read views and 16 functions** (14 workflow functions, plus the audit reader and export logging).
- **Changes existing tables slightly:**
  - Two check constraints on `workspaces` fix "human verification before CRM" and "no auto-merge by name" permanently on. Existing rows already have both on.
  - Change logging on the 5 existing identity and workspace tables.
  - Five indexes on existing tables.
  - Six "Not Configured" integration rows for each existing workspace.
- **No data is deleted.** The frontend keeps running in demo mode; nothing in the app uses these tables yet.

Commands, used only after approval: preview with `npx supabase db push --dry-run`, then push with `npx supabase db push --yes --remote`. The Supabase CLI login currently lacks privileges for remote queries (HTTP 403), so it may need a fresh `npx supabase login` first.
