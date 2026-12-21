# Channeliam Audience Intelligence — Backend Architecture

_Status (2026-12-21): steps 3 and 5 (frontend data layer and domain cutover) are **built and tested locally** behind `VITE_DATA_SOURCE=supabase`, which is not activated in production. See [FRONTEND_SUPABASE_INTEGRATION_REPORT.md](FRONTEND_SUPABASE_INTEGRATION_REPORT.md) and §6. Earlier status (2026-12-19): rollout steps 1–2 are done: decisions approved, migrations 0001–0004 and Auth config applied to the production project, and frontend authentication built and tested locally (disabled by default). For step 4, migrations **0005–0012 are written, tested locally and applied to production (2026-12-19)**; the app does not use them yet. See [DATABASE_IMPLEMENTATION_REPORT.md](DATABASE_IMPLEMENTATION_REPORT.md). The demo implementation (`src/services/*`, `src/data/*`, localStorage) is unchanged and stays in place until each domain is cut over. Google OAuth is out of scope: sign-in is email/password with invitations, email verification, password reset, and MFA for owners and admins._

| Document | Contents |
|---|---|
| **BACKEND_ARCHITECTURE.md** (this) | System overview, components, data flows, Edge Functions, environments, rollout, approval decisions |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | Enums, tables, keys, indexes, views, RPCs, migration sequence |
| [SECURITY_PLAN.md](SECURITY_PLAN.md) | Auth, RBAC, RLS, secure functions, audit, secrets, compliance |
| [API_INTEGRATION_PLAN.md](API_INTEGRATION_PLAN.md) | YouTube, Meta, Gemini, profile research, CRM |
| [FRONTEND_BACKEND_MAPPING.md](FRONTEND_BACKEND_MAPPING.md) | Every route, action, type and service method mapped to the backend |
| [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) | Frontend stabilisation results and remaining blockers |

---

## 1. Scope and constraints

- **New, dedicated Supabase project** for Audience Intelligence only. No connection to, and no dependency on, the Channeliam CRM database. CRM integration later happens over an API boundary ([API_INTEGRATION_PLAN.md §6](API_INTEGRATION_PLAN.md)).
- The browser holds **only** the Supabase URL and publishable (anon) key. All third-party calls (YouTube, Meta, Gemini, web research, CRM) run in **Supabase Edge Functions** with server-side secrets.
- The frontend design and functionality do not change. The existing `I*Service` interfaces remain the contract; Supabase-backed implementations replace the demo ones one domain at a time.
- Multi-workspace by design (every row owned by a workspace), launching with one Channeliam workspace _(approval D3)_.

## 2. System overview

```mermaid
flowchart LR
  subgraph Browser["React SPA (Vite)"]
    UI[13 routes / pages]
    SVC["I*Service interfaces<br/>Supabase implementations"]
    UI --> SVC
  end

  subgraph Supabase["Supabase project (Mumbai region)"]
    AUTH[Auth<br/>SSO / magic link]
    API[PostgREST<br/>tables · views · RPCs]
    DB[(Postgres<br/>RLS on every table)]
    RT[Realtime<br/>notifications, queue]
    ST[Storage<br/>avatars]
    Q[[pgmq queues]]
    CRON[pg_cron]
    VAULT[(Vault<br/>OAuth tokens)]
    subgraph EF["Edge Functions (Deno)"]
      ING[youtube-sync / meta-sync / meta-webhook]
      CLS[classify-comments]
      RES[research-profile]
      ADM[invite-member / integration-oauth]
      CRM[crm-sync · later]
    end
  end

  subgraph External
    YT[YouTube Data API v3]
    META[Meta Graph API]
    GEM[Gemini API]
    WEB[Public web:<br/>company sites, search]
    CRMX[Channeliam CRM API · later]
  end

  SVC -- "JWT (anon key + session)" --> API
  SVC --> AUTH
  SVC --> RT
  SVC --> ST
  SVC -- "invoke (JWT)" --> ADM
  API --> DB
  CRON --> ING
  CRON --> CLS
  CRON --> RES
  DB --> Q
  Q --> CLS
  Q --> RES
  Q --> CRM
  ING --> YT
  ING --> META
  META -- webhooks --> ING
  CLS --> GEM
  RES --> GEM
  RES --> WEB
  CRM --> CRMX
  EF -- "service role (server only)" --> DB
  EF --> VAULT
```

## 3. Components

| Component | Responsibility |
|---|---|
| **Supabase Auth** | Invite-only users; Google Workspace SSO and/or magic link; MFA for admins |
| **Postgres + RLS** | System of record; workspace isolation; business rules in `SECURITY DEFINER` RPCs; append-only history |
| **PostgREST** | CRUD on tables/views with RLS; RPCs for multi-table workflows and aggregates |
| **Realtime** | Notifications bell, Research Queue and Verification Queue live updates |
| **Storage** | Private `avatars` bucket (replaces the ~600 kB bundled JPEGs) |
| **Queues (`pgmq`)** | `comment_classification`, `profile_research`, `crm_sync` (later). Durable, retryable, visibility timeouts |
| **`pg_cron` + `pg_net`** | Schedules: ingestion every 15 min, queue workers every minute, retention purges nightly, token-expiry check hourly |
| **Edge Functions** | All external I/O and secrets (§5) |
| **Vault** | Encrypted per-workspace OAuth tokens |

## 4. Data flows

### 4.1 End-to-end pipeline (matches the frontend's `PipelineStage` sequence)

```mermaid
flowchart TD
  A[Content source registered<br/>content_sources] --> B[Comment collection<br/>youtube-sync / meta-sync / meta-webhook]
  B -->|upsert| C[(social_identities<br/>comments: Pending Classification)]
  C -->|enqueue| D[Comment classification<br/>classify-comments → Gemini]
  D -->|update current values<br/>+ ai_analyses row| E[(comments: Classified)]
  E --> F{Unique identity detection}
  F -->|known identity linked| G[person_profiles]
  F -->|new identity| H[Unmatched / Potential candidate<br/>never auto-merged by name]
  H -->|analyst links| G
  E --> I{Business relevance filtering<br/>relevance ≥ workspace threshold}
  I -->|pass| J[research_jobs: Research pending<br/>enqueue profile_research]
  I -->|fail| K[comments: Filtered Out]
  J --> L[Profile research<br/>research-profile → Gemini + public web]
  L --> M[Evidence extraction<br/>profile_evidence: awaiting_review]
  M --> N[Verification queue<br/>person_profiles: awaiting_review]
  N -->|review_profile| O{Reviewer decision}
  O -->|Approved| P[human_verified]
  O -->|Rejected / Uncertain / More research| N
  P --> Q[create_or_get_lead → qualified_leads]
  Q -->|approve_lead_for_crm| R[Approved for CRM]
  R -.later.-> S[crm-sync → Channeliam CRM]
```

### 4.2 Read path (any page)

```mermaid
sequenceDiagram
  participant P as Page (React)
  participant S as Supabase service impl
  participant R as PostgREST
  participant DB as Postgres (RLS)
  P->>S: profileService.query(filters, page, sort)
  S->>R: GET /v_person_profiles?workspace_id=eq.W&…&order=…&limit/offset (count=exact)
  R->>DB: SELECT as role authenticated, JWT sub = user
  DB-->>DB: RLS: private.is_member(workspace_id)
  DB-->>R: rows + total
  R-->>S: JSON
  S-->>P: PaginatedResult<PersonProfile>
```

### 4.3 Workflow write path (e.g. Verification Queue → Approve)

```mermaid
sequenceDiagram
  participant P as VerificationQueue page
  participant R as PostgREST
  participant F as review_profile() SECURITY DEFINER
  participant DB as Tables
  P->>R: POST /rpc/review_profile {profile_id, 'Approved', note}
  R->>F: call as authenticated
  F->>F: resolve workspace, check has_role(reviewer+), aal2 if required
  F->>DB: lock profile; set human_verified, verified_by = auth.uid()
  F->>DB: evidence awaiting_review → human_verified
  F->>DB: lead Awaiting Verification → Qualified
  F->>DB: insert verification_events, audit_log
  F->>DB: private.notify_members(...)
  F-->>P: updated profile
  Note over P: Realtime pushes the notification to other members
```

### 4.4 Background job path (research)

```mermaid
sequenceDiagram
  participant U as Analyst
  participant DB as Postgres
  participant Q as pgmq profile_research
  participant C as pg_cron (every minute)
  participant W as research-profile (Edge Function)
  participant G as Gemini + public web
  U->>DB: rpc enqueue_profile_research(profile)
  DB->>DB: insert research_jobs (pending) + event
  DB->>Q: send {job_id, workspace_id}
  C->>W: POST (Vault-held cron secret)
  W->>Q: read batch (visibility timeout 5 min)
  W->>DB: job → Research running
  W->>G: grounded search + fetch allowed pages
  G-->>W: structured findings + source URLs
  W->>DB: ai_analyses, profile_evidence (awaiting_review), events
  W->>DB: job → completed / Manual review required / failed (attempts+1)
  W->>Q: delete (success) or leave for retry (max 3, backoff)
```

## 5. Edge Functions

| Function | Trigger | Auth | Does | Secrets |
|---|---|---|---|---|
| `invite-member` | UI (Settings → Team) | User JWT, owner/admin | Creates `workspace_invitations` row, sends Supabase Auth invite | service role |
| `integration-oauth` | UI (Integrations → Connect), OAuth redirect | User JWT (start), signed `state` (callback) | Google/Meta OAuth code exchange; stores tokens in Vault; updates `integrations` | Google/Meta client secrets |
| `integration-health` | Cron hourly | Cron secret | Refreshes tokens, checks scopes and expiry, sets `Token Expired` / `Permission Required` | as above |
| `youtube-sync` | Cron every 15 min; UI "Sync now" | Cron secret / user JWT (analyst+) | Pulls new comments for `Active` YouTube sources; upserts identities and comments; `ingestion_runs`; enqueues classification | `YOUTUBE_API_KEY` (+ OAuth token if own-channel access needed) |
| `meta-sync` | Cron every 15 min | Cron secret | Pulls Instagram media comments, Facebook post comments, ad-post comments for `Active` Meta sources | Page/IG tokens (Vault) |
| `meta-webhook` | Meta webhook POST | `X-Hub-Signature-256` | Real-time comment events → same upsert path as `meta-sync` | `META_APP_SECRET`, verify token |
| `classify-comments` | Queue worker (cron every minute) | Cron secret | Batches `Pending Classification` comments → Gemini structured output → updates comment columns + `ai_analyses`; applies relevance threshold; creates research jobs / identity candidates | `GEMINI_API_KEY` |
| `research-profile` | Queue worker (cron every minute) | Cron secret | Grounded research for one profile → evidence + summary + job events | `GEMINI_API_KEY` |
| `crm-sync` | Queue worker (later) | Cron secret | Duplicate check and push of approved leads to the CRM API | CRM credentials |
| `notification-digest` | Cron daily | Cron secret | Email digest for members with digest enabled | email provider key |

Shared code (`supabase/functions/_shared/`): Supabase admin client, workspace-scoped query helpers, Gemini client with JSON-schema validation (Zod), SSRF-safe fetch, retry/backoff, structured logging without personal data.

## 6. Frontend integration architecture

**As built (2026-12-21).** The layout below was the plan. What exists:

```
src/
  lib/supabase.ts                 browser client (publishable key only), lazy-loaded
  auth/…                          AuthProvider, login, route guard, workspace switcher
  backend/
    api.ts                        reads (18 domains) + writes (RPC / granted columns) + refresh()
    mappers.ts, assemble.ts       DB rows → existing TS types → in-memory store
    errors.ts                     Postgres/PostgREST codes → user messages
    queryClient.ts                TanStack Query defaults
    DataGate.tsx                  demo: pass-through · supabase: lazy LiveDataProvider
    LiveDataProvider.tsx          queries, loading/error/empty, cache clear on sign-out and switch, session recovery
  services/actions.ts             one write API for pages: demo → old services, live → backend/api.ts
  services/demoRepository.ts      demo store (live mode: memory-only, filled by assembleState)
```
- All 13 routes, the existing services and the existing components are kept. Only the write calls and some live-mode wording changed.
- No Edge Function exists yet, so research jobs wait in the queue and invitations are not emailed.

**Original plan:**

```
src/
  lib/supabase.ts                 createClient(VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY)
  lib/database.types.ts           generated by `supabase gen types typescript`
  auth/AuthProvider.tsx           session, current user, active workspace, role
  services/
    demo/…                        current implementations (moved, unchanged)
    supabase/…                    new implementations of the same I*Service interfaces
    index.ts                      picks implementation per domain (feature flag)
```
- Interfaces become async (`Promise<…>`), as documented in [PRODUCTION_READINESS.md §3](PRODUCTION_READINESS.md). The demo implementations are wrapped first so the UI keeps working before any table exists.
- TanStack Query for caching, loading/error states and invalidation; Realtime events invalidate the relevant queries _(approval D22)_.
- Mapping rows ↔ existing TS types happens in one mapper per domain, so pages keep their current props.

## 7. Environments and deployment

| Environment | Supabase | Data | Purpose |
|---|---|---|---|
| Local | `supabase start` (Docker) | `seed.sql` demo workspace | Development, pgTAP tests |
| Staging | Separate project (or a Supabase branch) | Demo workspace + test integrations (Meta test app, test channel) | QA, Meta App Review screencasts |
| Production | New dedicated project, Mumbai region, Pro plan (PITR backups) | Real data only; no demo seed _(approval D20)_ | Live |

- Migrations are applied only via the Supabase CLI from CI (`supabase db push`) after review; no dashboard schema edits.
- Edge Functions deployed from CI with `supabase functions deploy`; secrets set with `supabase secrets set` by an admin, never committed.
- Generated DB types are committed and checked in CI (fail if stale).
- Backups: daily + point-in-time recovery (Pro plan); restore drill before go-live.
- Observability: Supabase logs + function logs; alert on ingestion failures, queue depth, token expiry and AI error rate.

## 8. Rollout sequence

| Step | Deliverable | Depends on |
|---|---|---|
| 1 | Approve decisions (§9) | — |
| 2 | Create Supabase project(s); migrations 0001–0004; Auth config; `AuthProvider`, login, route guard | 1 |
| 3 | TanStack Query data layer, action layer, loading/error/empty states ✅ built and tested locally (2026-12-21) | — (parallel with 2) |
| 4 | Migrations 0005–0012 ✅ written + plain-SQL tests ✅ (applied 2026-12-19); 0013 advisor fix (applied); 0014 read RPCs, 0015 queues/cron, 0016 storage; seed demo workspace in local/staging | 2 |
| 5 | ✅ All domains connected behind `VITE_DATA_SOURCE` and tested locally; production activation awaits approval. Planned order was: Sources → Comments/Identities → Profiles/Evidence → Companies → Verification → Leads → Research Queue → Analytics/Search → Notifications/Settings/Integrations | 3, 4 |
| 6 | `youtube-sync` (API key, public comments) + `classify-comments` | 4 |
| 7 | `research-profile` | 6 |
| 8 | Meta integration (needs Meta App Review + Business Verification, which takes weeks — start the paperwork at step 1) | 4 |
| 9 | Security review, load test, restore drill, go-live | 5–7 |
| 10 | CRM integration (`crm-sync`) once the CRM exposes an API | separate project |

## 9. Decisions

### Outcomes (approved 2026-12-19)

| # | Outcome |
|---|---|
| D1–D11 | Approved as recommended. **D2 refinement:** analysts may verify, but never their own evidence |
| D12 | Approved: Gemini paid API, pinned model versions, server-side calls only, usage tracking, workspace daily limits. **Validate data handling before production** |
| D13 | Approved: no scraping of sites that prohibit it |
| D14 | Approved |
| D15 | Configurable retention policies (`workspace_retention_policies`, built in 0003) and a 24-month audit log. **Legal requirements flagged for review before production** (`legal_reviewed_at` stays null until then) |
| D16 | Approved: YouTube API key for public comments |
| D17 | **Deferred** to the Meta integration phase |
| D18 | Mumbai; separate staging and production projects; staging on Free, Pro to be evaluated for production |
| D19 | Approved, subject to configuring the Channeliam email domain |
| D20, D21 | Approved (MFA enforced in the database since 0004) |
| D22 | Approved: TanStack Query |
| D23, D24 | Approved (AI daily limits are workspace columns since 0003, owner-only) |

### Original proposals

| # | Decision | Recommendation |
|---|---|---|
| D1 | Sign-in method | Google Workspace SSO for staff + magic link for invited externals; public sign-up disabled |
| D2 | Role model and separation of duties | 5 roles (owner, admin, analyst, reviewer, viewer); analysts **cannot** verify, or may verify only evidence they didn't create |
| D3 | Tenancy | Multi-workspace schema; launch with a single "Channeliam" workspace |
| D4 | Enum values | Use the existing TypeScript labels as Postgres enum values (zero frontend mapping) |
| D5 | New comment state | Add `Pending Classification` to `ProcessingStatus` (frontend union gains one value) |
| D6 | Workspace settings storage, and whether digest/alert toggles are per workspace or per user | Columns on `workspaces`; keep toggles per workspace now, move to per-user preferences later if wanted |
| D7 | Identity-resolution policy | Create a `person_profile` only when an identity's comment passes the relevance threshold; similar names become `Potential` candidates; never auto-merge by name |
| D8 | Lead scores | Read live from the profile (no copies); add snapshots only if you need "score at time of qualification" reporting |
| D9 | Priority | Profile keeps an AI `recommended_priority`; the lead's `priority` is analyst-owned |
| D10 | Derived profile/identity stats | Compute in views now; add trigger-maintained counters only if lists get slow |
| D11 | Research jobs | Keep history; at most one active job per profile |
| D12 | AI provider and data use | Gemini **paid tier** (data not used for training), pinned model versions; Flash-class model for classification, Pro-class for research; comment text and public profile data are sent to Google |
| D13 | Public profile research sources | Gemini with Google Search grounding + fetching company websites; **no** LinkedIn or other ToS-restricted scraping (LinkedIn URLs are only recorded when users supply them) |
| D14 | Integrations catalog | Remove the "Supabase" card (it is the platform); keep YouTube, Instagram, Facebook, Meta Ads, Gemini; the "Claude" card is removed unless a second AI provider is wanted |
| D15 | Retention and legal | Retention periods in [SECURITY_PLAN.md §10](SECURITY_PLAN.md); legal review of DPDP/GCC obligations; audit log 24 months |
| D16 | YouTube access | Start with an API key (public comments, no OAuth); add OAuth only if held-for-review or members-only comments are needed |
| D17 | Meta app | Which Meta Business account owns the app; start Business Verification and App Review early; which Pages, IG accounts and ad accounts are in scope |
| D18 | Supabase region and plan | Mumbai (ap-south-1); Pro plan for PITR backups; separate staging project |
| D19 | Email sender | Custom SMTP (e.g. Resend or Amazon SES) on a Channeliam domain for invites, magic links and digests |
| D20 | Demo workspace | Seed only in local and staging; not in production |
| D21 | MFA | Required for owners/admins; recommended for reviewers |
| D22 | Frontend data layer | Adopt TanStack Query |
| D23 | Leadership evidence model | Keep `company_leadership_evidence` separate from `profile_evidence` (different subject and shape) |
| D24 | Budget guardrails | Daily caps on AI calls per workspace (classification batch size, research jobs per day) |
