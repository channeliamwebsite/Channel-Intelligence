# YouTube integration and comment intelligence: audit, design and plan

Branch `feature/youtube-intelligence`. Written 2026-12-22, before the code; steps 1–5 of §7 are now built. Migrations 0014 and 0015 were applied to production on 2026-12-22. Migrations 0016 and 0017 (2026-12-23) fix the blockers found by the audit and are **not applied yet**. The functions are not deployed and the frontend is not merged.

## 1. Existing architecture audit

| Area | What exists | Effect on this work |
|---|---|---|
| Database | Migrations 0001–0013 on production. Every table has `workspace_id`, composite foreign keys, RLS, and column grants. Clients cannot write comments, identities, runs or integrations | The write side belongs in server-only functions |
| Edge Functions | None. `docs/BACKEND_ARCHITECTURE.md` §5 names `youtube-sync` and `classify-comments` | These two are built, with those names |
| Job tracking | `ingestion_runs` exists but has no progress, lease, retry or dedupe | Extended, not replaced |
| AI history | `ai_analyses` is append-only and records model, prompt version, status, error and time | Used as is |
| Integration settings | `integrations` has one "Not Configured" row per provider. A check constraint refuses secret-looking keys in `config` | Used for channel details |
| Frontend | Pages read an in-memory store filled by `src/backend/*` (live) or the demo data. All writes go through one layer | Live-only components are lazy-loaded, so demo builds never contain them |

Problems found that importing real comments would have exposed:

1. **`v_comments.related_comment_ids` compares every comment with every other one.** The app reads it for every row, so load time grows with the square of the comment count (17 s at 1,000 comments). The app now works this out in the browser, and 0016 rewrites the view, which also fixes the app version that is live today.
2. **The app refuses to load a workspace with more than 20,000 comments.** It now loads the newest 5,000, and a video's own comments on demand.
3. **Unclassified comments were hidden.** They are now shown as "Pending Classification", with no made-up category or score.
4. **Every write to `content_sources`, `integrations` and `social_identities` is audited.** A bulk sync would flood a log kept for 24 months. Sync writes are recorded in `ingestion_runs` instead. Human edits are still audited.

## 2. Tables reused

| Need | Table |
|---|---|
| Connection, channel, status, errors, quota | `integrations` |
| Videos | `content_sources` (unique per workspace + platform + video ID) |
| Comment authors | `social_identities` |
| Comments and replies | `comments` (unique per workspace + video + comment ID) |
| Sync and classification jobs | `ingestion_runs` |
| AI output, model, time | `ai_analyses` |
| Daily AI limit, relevance threshold | `workspaces` columns |

0015 creates no table. 0016 adds one, `private.erased_identities` (hashes of accounts that must not be imported again).

## 3. Migrations (additive)

- **0014** adds two enum values: source type `YouTube Video` (the API cannot say whether a video is an interview or an editorial) and category `Investment Interest`. Postgres cannot remove enum values, so this one is not reversible. Unused values are harmless.
- **0015** adds columns to the tables above, the functions in §4, and appends columns to two views. The reverse script is in `supabase/rollback/`.

- **0016** deletes expired YouTube data, makes erasure last, adds `erase_identity()` and rewrites `v_comments`. Reverse script: `supabase/rollback/0016_down.sql`.
- **0017** turns on `pg_cron` and schedules one job, `youtube-data-expiry`, every day at 20:30 UTC (02:00 in India). It runs inside the database, calls no API, and fails to apply if `pg_cron` is missing.

## 4. Backend functions and worker

```
Browser ── user JWT ──▶ youtube-sync / classify-comments (Edge Functions)
                          │ 1. database checks role + two-step verification, with the caller's own JWT
                          │ 2. work goes through server-only SQL functions
                          ├──▶ YouTube Data API v3 / Gemini
                          └──▶ calls itself (secret key) until the job ends
```

- **Jobs.** At most one active job per workspace and kind, enforced by a unique index. Each worker slice takes a lease, so two workers cannot process the same job. Slices last about a minute, save their place, and hand over to the next. A job stops after 400 slices whatever happens.
- **No scheduled imports.** Nothing is fetched or classified unless a person presses a button. The only scheduled job deletes expired data (0017). If a worker dies, the lease expires and the page offers **Resume**.
- **Video discovery.** `playlistItems.list` on the channel's uploads playlist plus `videos.list`: 2 units per 50 videos. `search.list` is avoided (100 calls a day).
- **Comments.** `commentThreads.list`, and `comments.list` when a thread has more replies than the first response included: 1 unit per 100. Videos whose comment count has not changed are skipped unless their data is over 14 days old or a full refresh is asked for.
- **Refusals.** When YouTube refuses a video's comments, the worker asks about the video itself (1 unit) before closing it. If that is refused too, or Google names a problem with the project, the job stops as `access_denied` and no video is changed.
- **Quota.** Every call is counted, including failed ones. A sync stops at the workspace's daily budget (default 8,000 of 10,000) or when YouTube refuses, keeps its place, and can be resumed after midnight Pacific.
- **Authors.** If YouTube gives no author channel ID, the comment gets its own placeholder author marked as such. Two unknown authors are never merged.
- **Classification.** Manual, with a cap per job and the existing daily workspace limit. Ten comments per request, output checked against a schema, one retry individually if a batch is refused, and three attempts per comment. Results go to `ai_analyses` plus the comment's classification columns. The source text is never written. No lead, research job or approval is ever created.

### AI categories

| Requested | Stored category |
|---|---|
| Business inquiry | Business Interest |
| Service interest | Product/Service Enquiry |
| Entrepreneurial interest | Entrepreneurial Interest |
| Investment interest | Investment Interest (new) |
| Partnership opportunity | Partnership Interest |
| Event or workshop interest | Event Interest |
| General engagement | General Appreciation |
| Spam or irrelevant | Irrelevant/Spam |

## 5. Credentials

Edge Function secrets only. Never in `VITE_` variables, the database or the repository.

| Name | Needed for |
|---|---|
| `YOUTUBE_API_KEY` | Channel, videos, comments. OAuth is not needed for public data |
| `GEMINI_API_KEY` | Classification |
| `GEMINI_MODEL` (optional) | Defaults to `gemini-helium` |

`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEYS`, `SUPABASE_SECRET_KEYS` and `SUPABASE_JWKS` are supplied by Supabase.

## 6. YouTube policy points that need a decision

From the [Developer Policies](https://developers.google.com/youtube/terms/developer-policies) and the [derived-metrics policy](https://developers.google.com/youtube/terms/derived-metrics-policy), read 2026-12-22:

1. **AI labels need YouTube's agreement.** Creating derived data is prohibited by default. Sentiment analysis and content tagging are allowed after accepting YouTube's amendment, through its audit and quota form (use case "Analytics Reporting"). The policy does not clearly mention identifying individual commenters as leads. Ask YouTube or a lawyer before relying on it.
2. **30-day limit.** Data fetched with an API key must be refreshed or deleted within 30 days. Since 0016, data a sync has not confirmed for 28 days is deleted every night: comments with their AI results, commenters not linked to a person, and names, pictures and video details. Links and settings made by people stay, and a later sync fills the details in again.
   - **Sync without dates at least every two weeks.** Otherwise comments are deleted. A later sync imports them again, but AI results and relevance decisions are lost, and classifying again costs money.
   - The connected channel's own name and picture are refreshed only when the channel is connected again. The nightly job does not clear them.
3. **Protected attributes** (religion, politics, health and so on) must not be inferred. The AI instructions forbid it.

4. **Erasure.** Owners and admins can erase a commenter from the comment panel. Later syncs skip the account. A reply by someone else that mentions the person by name is not found automatically.

## 7. Implementation plan

1. Migrations 0014 and 0015, with database tests.
2. Shared worker code, plain TypeScript with no Deno dependency, so it can be tested in Node.
3. The two Edge Functions.
4. Integrations, Sources and Comments pages.
5. Tests: database, worker against a fake YouTube and Gemini with a real local Postgres, then both builds and a browser check.
6. After approval, in this order: apply migrations (0014 and 0015 are done; 0016 and 0017 are next), set secrets, deploy the two functions, then merge the frontend. **The frontend reads columns added in 0015, so merging first would break production.**
7. Test Connection and a first sync with a short date range on the real channel.

## 8. Test results (local only)

2026-12-23, with migrations 0016 and 0017:

- Database: 560 of 560 passed on a fresh Postgres 17 (44 are new). The rollback script restores the 0015 functions, views, tables, indexes, policies, triggers and grants exactly, with or without 0017.
- Worker: 30 of 30 passed (4 are new).
- Speed with 100,000 comments: the live site's comment query takes 0.3 s for the first 1,000 rows (it did not finish before), the new app's query 0.06 s, and deleting all 100,000 at once 5 s.
- Browser: 6,116 comments, the 5,000 notice, erasing a commenter and syncing again.
- **Not tested:** `pg_cron` itself. The local database uses a stand-in that only records the schedule.

2026-12-22:

- Database: 516 of 516 passed on a fresh Postgres 17 with migrations 0001–0015 (91 are new).
- Worker: 26 of 26 passed against fake YouTube and Gemini servers and the real SQL functions.
- Browser: connect, sync, classify, video filter and viewer role checked against the same local setup. Demo mode shows the same text as `main` on all 13 pages.
- **Not tested:** the real YouTube and Gemini services, and the two `index.ts` entry points with `runtime.ts`, which need Supabase's Deno runtime.
