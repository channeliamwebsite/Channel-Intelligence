# Facebook and Instagram: audit and plan

Written 2026-12-26 on branch `feature/meta-integration`. Nothing here is deployed.

## What the audit found

| Area | Today | Decision |
|---|---|---|
| `integrations` | One row per workspace and provider, `facebook` and `instagram` rows exist | Reuse |
| `private.integration_secrets` | Created in 0009 for Vault tokens, never used | Reuse for the Page token |
| `ingestion_runs` | Jobs with lease, saved place, resume, daily call budget. Kinds: YouTube and classification only | Reuse, add two kinds |
| `content_sources`, `comments`, `social_identities` | Already hold a platform, unique per platform ID | Reuse, no second comment model |
| `handler.ts` | Sign-in, workspace and role checks for functions | Reuse, with a small opening for other job types |
| `sync.ts`, `youtube.ts` | YouTube shapes and rules | Leave alone, write a Meta worker beside them |
| `authorize_integration_action`, `start_ingestion_run` | Tied to the YouTube pilot setting | Leave alone, add Meta versions |
| Erasure, nightly deletion, audit log | Rules name YouTube only | Extend to Facebook and Instagram |
| `ingestion_overview`, classification queue | Count and take comments of **every** platform | Limit both to YouTube, otherwise Meta comments would appear in YouTube totals and reach Gemini |
| Restore after a backup | Re-erases people on the erasure list | Also removes all Meta connections and Meta data |
| Linking a commenter to a person profile | Possible for any commenter | Blocked for imported Facebook and Instagram commenters |

## How it works

1. **Connect.** The browser asks `facebook-oauth` or `instagram-oauth` for a sign-in address. Meta returns to `/integrations` with a one-time code. The signed-in member's browser hands it to the function, which checks the state, the member and the workspace. There is no public callback to attack.
2. **Choose a Page.** The workspace owner picks one. Only the token of that Page is kept, encrypted in Supabase Vault. The person's own token is deleted.
3. **Import.** `facebook-sync` or `instagram-sync` reads posts, comments and replies in resumable steps.
4. **Webhooks.** `meta-webhook` checks Meta's signature, then stores comments on posts that were already imported, and carries out deletions.

## Safeguards, all enforced in the database

- `collection_enabled` is **off** for every workspace. Until a separate, approved migration turns it on, no import can start and no webhook can add a comment. Deletions always work.
- After that, pilot mode still applies: owner only, 1 or 2 posts, 31 days, 100 comments, no webhook additions.
- Commenter names, pictures and profile links are never requested. The account ID is turned into a one-way code before it is stored. That code is pseudonymous, not anonymous.
- Data that a sync has not confirmed for 28 days is deleted. Meta sets no fixed number of days; this copies the YouTube rule until the legal review decides.
- Gemini never receives Facebook or Instagram comments.

## Order of work

Migrations 0020 and 0021 with a rollback, functions, cards and import panel, tests with mock answers, documents. Release only after approval, in the order database, functions, website.
