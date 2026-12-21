# Frontend ↔ Supabase Integration Report

_Date: 2026-12-21. Status: **built and tested locally; not activated.** Demo mode is still the default, and the Vercel deployment and the production database were not changed._

Related: [FRONTEND_BACKEND_MAPPING.md](FRONTEND_BACKEND_MAPPING.md) · [BACKEND_ARCHITECTURE.md](BACKEND_ARCHITECTURE.md) · [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) · [DATABASE_IMPLEMENTATION_REPORT.md](DATABASE_IMPLEMENTATION_REPORT.md)

---

## 1. Summary

- The app can now run in one of two modes, set at build time:

  | Variable | Demo (default) | Supabase mode |
  |---|---|---|
  | `VITE_DATA_SOURCE` | `demo` | `supabase` |
  | `VITE_AUTH_MODE` | `off` | `supabase` (required) |

- **Supabase mode** works like this:
  - Reads go through TanStack Query, one query per domain, keyed by the active workspace.
  - Writes go through one action layer (`src/services/actions.ts`). It calls the approved database functions (RPCs), or the table columns the database grants to clients, and then refreshes the affected data.
  - Pages, components and the 13 routes are unchanged apart from wording that would be wrong in live mode, and controls that cannot work there.
- **Demo mode** behaves exactly as before. The same action layer wraps the old in-memory services, so every page has a single code path.
- **Production**:
  - No migration was written or applied; production stays at 0001–0013.
  - No production configuration changed, no production data was inserted, and Vercel was not touched.
- **Testing** was done only against a throwaway local PostgreSQL 17 database. Section 5 has the details.

## 2. How it fits together

```
AppShell
 └─ DataGate                      demo → children unchanged
     └─ LiveDataProvider (lazy)   supabase → QueryClientProvider
         ├─ useQueries: 18 domains, key ['ws', workspaceId, domain]
         ├─ assembleState()  →  demoRepository.replaceState()   (memory only, never localStorage)
         ├─ loading skeleton · error + Retry · amber "could not be refreshed" banner
         ├─ no workspace → message;  workspace switch / sign-out → cache cleared
         └─ auth error → refreshSession → else signOut → /login?next=…
pages/components ── read: existing services (unchanged) ── write: actions.* via useActionRunner()
actions.ts ── demo: old sync services ── live: backend/api.ts → RPC / granted column write → refresh()
```

**Domain queries.** One query per domain; the domain list is `DOMAINS` in `api.ts`:
- `fetchAll` reads in pages of 1,000 rows, up to 20,000.
- Every query names its workspace explicitly, and RLS enforces the same boundary again.
- After a write, `refresh()` invalidates the affected domains and rebuilds the page store straight from the cache. The page therefore already shows the change when the success message appears.

**Errors.**
- `backend/errors.ts` turns Postgres and PostgREST codes into plain messages (permission, not found, rule, duplicate, invalid, limit, state, auth).
- When a direct column write changes 0 rows, the UI treats it as a permission refusal, never as a silent success.

**Action runner.** `useActionRunner()` provides `run(failTitle, fn)` and `pending`:
- It shows a warning toast on failure and disables submit buttons while a write is in flight.
- On an expired session it raises `channeliam:auth-expired`, which starts session recovery.

**Workspace isolation.** The active workspace comes from `AuthContext`:
- `setActiveWorkspace` is set before any query runs.
- Query keys include the workspace ID.
- Switching workspaces clears the previous workspace's cache.
- Writes always send the active workspace ID. Composite foreign keys and RLS reject references to another workspace.

## 3. Module status

| Route / module | Status | Notes |
|---|---|---|
| `/dashboard` | **Fully connected** | KPIs, trend and charts are computed from live rows. The "Demo" KPI badges and demo activity text are hidden in live mode. |
| `/comments` + comment drawer | **Fully connected** | Only classified comments are shown. Comments still in "Pending Classification" are hidden until the AI pipeline exists. Relevance, add-to-leads and manual identity link all work. Export is logged. |
| `/profiles` | **Fully connected** | Export is logged. |
| `/profiles/:id` | **Fully connected** | Edit, review, research note (a URL becomes user-supplied evidence), queue research, link/unlink identity, verify evidence and create lead all work. Live mode queues a research job instead of simulating one. |
| `/companies`, `/companies/:id` | **Fully connected** | Research notes work. |
| `/research` | **Partially connected** | The queue is read live and retry works for failed or manual-review jobs. Jobs stay "pending" because the research worker Edge Function does not exist yet. "Run Demo Research" is hidden in live mode. |
| `/leads` | **Fully connected** | Status, assignee (real workspace members), notes, CRM approval (duplicate-safe RPC) and CRM contact link all work. Export is logged. The CRM duplicate tip no longer mentions a demo record. |
| `/verification` | **Fully connected** | Approve, reject, uncertain, request research and edit all work. Separation of duties is enforced by the database. |
| `/analytics` | **Fully connected** | Computed from live rows. Export is logged. |
| `/sources` | **Fully connected** | Add, edit and pause/resume work. The "Demo Seed" filter is hidden. Collection itself waits for the YouTube/Meta integrations. |
| `/integrations` | **Partially connected** | Status per provider comes from the `integrations` table, and descriptions from the static catalog. Connect flows are not built (YouTube/Meta/Gemini are out of scope). |
| `/settings` | **Fully connected** | Thresholds and preferences are saved, and only changed columns are sent. The Team panel lists real members; it supports role change, removal, invitations and revoke. Reset Demo is hidden. |
| AppShell (notifications, workspace menu, user menu) | **Fully connected** | Mark one or all notifications read; switch workspace; sign out. "Reset Demo" is hidden in live mode. |
| CRM contacts (`crmContacts`) | **Demo only** | There is no CRM API, so live mode uses an empty list and duplicates are detected between leads inside the workspace. |

## 4. Write locations (32) → backend

The 28 action calls and 4 export logs in pages and components are listed below. "Granted column" means a direct write that RLS and column grants allow; every other row is a security-checked RPC.

| # | Where | Action | Live backend call |
|---|---|---|---|
| 1 | CommentDetailDrawer | `setCommentRelevance` | rpc `set_comment_relevance` |
| 2 | CommentDetailDrawer | `createOrGetLead` | rpc `create_or_get_lead` |
| 3 | CommentDetailDrawer | `linkIdentity` (manual link) | rpc `link_social_identity` |
| 4 | AppShell | `markNotificationRead` | rpc `mark_notifications_read` (own rows) |
| 5 | AppShell | `markAllNotificationsRead` | rpc `mark_notifications_read` |
| 6 | AppShell | `resetDemoData` | **Demo only.** Hidden in live mode; throws if called. |
| 7 | CompanyDetail | `addCompanyResearch` | rpc `add_research_note` (company) |
| 8 | Leads | `approveLeadForCrm` | rpc `approve_lead_for_crm` |
| 9 | Leads | `linkLeadToCrmContact` | rpc `link_lead_to_crm_contact` |
| 10 | Leads | `addLeadNote` | insert `lead_notes` (author defaults to `auth.uid()`) |
| 11 | Leads | `updateLeadStatus` | granted column `qualified_leads.status` (a trigger enforces the verification rules) |
| 12 | Leads | `assignLead` | granted column `qualified_leads.assigned_to` (the database checks the assignee is a workspace member) |
| 13 | ProfileDetail | `updateProfile` | granted columns on `person_profiles` (the company is linked only if it is in the same workspace) |
| 14 | ProfileDetail | `createOrGetLead` | rpc `create_or_get_lead` |
| 15 | ProfileDetail | `addProfileResearchNote` | rpc `add_research_note` (+ evidence for a URL) |
| 16 | ProfileDetail | `requestProfileResearch` | rpc `enqueue_profile_research` |
| 17 | ProfileDetail | `unlinkIdentity` | rpc `unlink_social_identity` |
| 18 | ProfileDetail | `linkIdentity` | rpc `link_social_identity` |
| 19 | ProfileDetail | `verifyEvidence` | rpc `verify_evidence` |
| 20 | ResearchQueue | `retryResearchJob` | rpc `retry_research_job` |
| 21 | ResearchQueue | `runDemoResearchJob` | **Demo only.** Button hidden in live mode; the job waits for the research worker. |
| 22 | Settings | `updateSettings` | granted columns on `workspaces` (admin + MFA; safety rules owner-only; two rules fixed on) |
| 23 | Settings | `resetDemoData` | **Demo only.** Section hidden in live mode. |
| 24 | Sources | `addContentSource` | insert `content_sources` |
| 25 | Sources | `updateContentSource` | granted columns on `content_sources` |
| 26 | Sources | `toggleSourceStatus` | granted column `collection_status` |
| 27 | VerificationQueue | `reviewProfile` | rpc `review_profile` |
| 28 | VerificationQueue | `updateProfile` (inline edit) | granted columns on `person_profiles` |
| 29 | Analytics | `logExport('analytics')` | rpc `log_export` |
| 30 | Comments | `logExport('comments')` | rpc `log_export` |
| 31 | Leads | `logExport('qualified_leads')` | rpc `log_export` |
| 32 | Profiles | `logExport('person_profiles')` | rpc `log_export` |

**New in live mode (Settings → Team, `LiveTeamPanel`).** These are shown only to roles that may use them:

| Action | Backend call | Limits |
|---|---|---|
| `setMemberRole` | rpc `set_member_role` | Only owners may change owner or admin roles. A workspace must keep one owner. |
| `removeMember` | rpc `remove_member` | — |
| `createInvitation` | insert `workspace_invitations` | `invited_by` = `auth.uid()`. **No email is sent**; delivery needs an Edge Function later. Only owners are offered the Admin role. |
| `revokeInvitation` | granted column `workspace_invitations.revoked_at` | — |

**Explicitly unsupported in live mode (documented, not silent):**
- Reset demo data. It is hidden, and throws if called.
- Running a research job from the browser. It is hidden; jobs are queued for a future worker.
- Real CRM contact lookup. There is no CRM API.
- Invitation email delivery.
- YouTube, Meta and Gemini connections. These are out of scope.

## 5. Testing

### 5.1 Static checks
- `bun run typecheck`: passes.
- `bun run build`: passes. The Supabase client and `backend/*` are separate lazy chunks, so demo builds do not load them.

### 5.2 Database contract tests (local throwaway PostgreSQL 17, port 55432)
- `supabase/tests/database/0013_frontend_api_contract.test.sql` adds **102 tests**. They check that every column and RPC `api.ts` uses exists with the expected permissions. They cover:
  - all five roles;
  - MFA;
  - cross-workspace refusals;
  - an empty workspace;
  - anonymous access.
- Full suite: **425 / 425 pass** (15 + 6 + 24 + 96 + 182 + 102).
- `assemble_check.ts` (row → UI type mapping): 13 / 13 pass.

### 5.3 End-to-end in the browser (local only)

**The stack.** Everything ran on this machine:

| Part | Details |
|---|---|
| Database | Throwaway database `channeliam_test_e2e`: migrations 0001–0013 plus test-only seed users and data (`supabase/tests/e2e/seed.sql`) |
| REST API | Official PostgREST 16.8 on 127.0.0.1:38330 (Windows release, downloaded with your approval; sha256 checked against GitHub's digest) |
| Auth | Test-only GoTrue stand-in `supabase/tests/e2e/auth-stub.mjs` on 127.0.0.1:54321. It issues HS256 JWTs with a throwaway secret and gives MFA users aal2. |
| App | Vite with `--mode e2e` (`.env.e2e`, no secrets) on port 3002 |

None of it touches the hosted project. The environment is rebuilt by `bash supabase/tests/e2e/setup.sh` (see the comments in that file for how to start each server).

**Sessions and isolation**

| Area | Result |
|---|---|
| Unauthenticated access | Redirects to `/login`. Anonymous REST reads → `42501 permission denied`. |
| Workspace isolation | The viewer sees only workspace 1 (3 profiles). No workspace-2 names appear on any route. Opening a workspace-2 profile by URL → "Profile not found". Cross-workspace update / lead creation is refused. The audit log shows no row in workspace 2 written by workspace-1 users. |
| Empty database | Empty Workspace: all 11 list routes render empty states, with no NaN/undefined and no errors. KPIs are 0. |
| Workspace switching | Switcher X: Channeliam → Empty Workspace through the workspace menu. Data switched, a toast was shown, and only the new workspace remains in the query cache. |
| Sign-out | Query cache emptied (18 → 0 queries), store emptied, nothing in localStorage, redirected to `/login`. |
| Session expiry | Stand-in forced every token to expire. The next refresh caused a refresh attempt, then sign-out to `/login?next=/sources`. Data cleared. |
| Loading state | Skeleton rows while queries load. |
| Error state | PostgREST stopped. The amber "Some data could not be refreshed … Showing the last loaded data" banner appeared with **Retry**, and the last data stayed visible. A lead status change during the outage showed a "Sync Failed" toast, and the select stayed at the saved value. After PostgREST restarted, Retry cleared the banner. |
| Database down at sign-in | The sign-in page shows the reason and the user stays signed out. |

**Roles**

| Role | Result |
|---|---|
| Viewer | All 14 write actions refused with a clear message. Mark notifications read and export logging are allowed. Demo-only actions are refused. |
| Analyst | These all succeeded and showed immediately: relevance, add source, rename, pause, company note, profile edit + company link + "Edited" history, research note + URL evidence, queue research, link/unlink identity, create lead (`created:true`), status, assign / unassign, lead note. Refused: verifying own evidence (separation of duties), CRM approval, settings, assigning to a workspace-2 user, "Contacted" on an unverified profile. |
| Reviewer | Succeeded: verify evidence (origin kept as `user_supplied`), approve profile (lead becomes Qualified), status Contacted, CRM approval, CRM contact link (Synced), request research, mark one / all notifications read. Refused: retrying a pending job, linking identities, adding sources. |
| Admin (MFA) | Succeeded: settings saved, role change, invitation create / list / revoke, member removal (roster updated). Refused: safety rule ("Only a workspace owner…"), promoting to owner, inviting an admin. |
| Owner (MFA) | Succeeded: owner-only threshold changed (65 → 70), admin invitation, repeat CRM approval (returns "already approved"). Refused: disabling the fixed safety rules, demoting the last owner. |

**UI write path and audit log**
- Adding a source through the Sources form showed the success toast and the new row together.
- The local audit log recorded each workflow action (review_profile, verify_evidence, create_or_get_lead, link/unlink, approve/link CRM, enqueue research, research note, export).

**Fixes made during testing**
- Data shown after a write could lag one render behind the success toast. Fixed by rebuilding the store from the cache in `refresh()`.
- Live-mode wording fixes: Dashboard "Demo" KPI badges, Sources "Demo Seed" filter, Leads CRM tip naming a demo record.
- The Team invite form offered "Admin" to admins, which the database refuses. It is now offered only to owners.

### 5.4 Demo mode regression
- Demo dev server (port 3000), all 13 routes: unchanged content (40 profiles, 20 leads), demo badges and Reset Demo present, no console errors.
- All 24 demo actions were exercised earlier through the same action layer; reset restores the seed.

### 5.5 Not tested here
- Against the hosted Supabase project, which was not activated. The real GoTrue (MFA enrolment, password reset emails) was tested in the earlier auth work, not in this pass.
- Realtime updates: none are subscribed yet. Data refreshes on focus, on Retry, every 30 s when stale, and after each write.

## 6. Files

**Created**
- `src/backend/errors.ts`, `mappers.ts`, `queryClient.ts`, `api.ts`, `assemble.ts`, `DataGate.tsx`, `LiveDataProvider.tsx`
- `src/services/actions.ts`, `src/services/liveContext.ts`
- `src/components/settings/LiveTeamPanel.tsx`
- `supabase/tests/database/0013_frontend_api_contract.test.sql`
- `supabase/tests/e2e/auth-stub.mjs`, `seed.sql`, `setup.sh`
- `.env.e2e` (local test settings, no secrets)
- `docs/FRONTEND_SUPABASE_INTEGRATION_REPORT.md` (this file)

**Modified**
- Data layer and types:
  - `src/services/demoRepository.ts` (live mode: empty, memory-only, `replaceState`);
  - `src/types/profile.ts`, `company.ts`, `lead.ts`;
  - `src/lib/supabase.ts` (comment only).
- Pages:
  - `src/pages/Dashboard.tsx`, `Comments.tsx`, `Profiles.tsx`, `ProfileDetail.tsx`;
  - `Companies.tsx`, `CompanyDetail.tsx`, `ResearchQueue.tsx`, `Leads.tsx`;
  - `VerificationQueue.tsx`, `Analytics.tsx`, `Sources.tsx`, `Integrations.tsx`, `Settings.tsx`.
- Components: `src/components/comments/CommentDetailDrawer.tsx`, `src/components/layout/AppShell.tsx`.
- Config and dependencies:
  - `.claude/launch.json` (local `dev-e2e` config);
  - `package.json` and lockfile: `@tanstack/react-query` 5.90.2, pinned.
- Docs: `docs/FRONTEND_BACKEND_MAPPING.md`, `BACKEND_ARCHITECTURE.md`, `DATABASE_SCHEMA.md`.

**Not changed**
- Production database: no migrations applied, no data inserted, no config changed.
- Vercel deployment.
- Demo data files.
- Existing migrations.

**Secrets**
- No service-role or secret key exists in the frontend.
- `.env.e2e` holds only a local placeholder key.
- The local JWT secret is a random throwaway value kept in the session scratch folder, outside the repository.

## 7. Before activating Supabase mode in production

1. Approve the switch. It means setting `VITE_DATA_SOURCE=supabase` and `VITE_AUTH_MODE=supabase` in Vercel; this is not done.
2. Create the first real owner through an invitation in the hosted project (no test users in production).
3. Optional follow-ups:
   - invitation email Edge Function;
   - research worker;
   - YouTube/Meta ingestion and classification, so comments leave "Pending Classification";
   - Realtime invalidation.
