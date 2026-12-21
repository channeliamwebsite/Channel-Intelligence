# Channeliam Audience Intelligence — External API Integration Plan

_Status: **proposal for approval**. No credentials exist yet and none are invented here. Every external call runs in a Supabase Edge Function (see [BACKEND_ARCHITECTURE.md §5](BACKEND_ARCHITECTURE.md)); the browser never calls YouTube, Meta, Gemini or the CRM directly._

> Platform API details (endpoints, quotas, permission names, review requirements) change over time. Verify each one against the provider's current documentation when implementation starts.

## 1. Common integration pattern

Every connector follows the same shape so ingestion, classification and research are interchangeable:

1. **Connection** (`integration-oauth`): admin connects an account → tokens stored in Vault (`private.integration_secrets`) → `integrations.status = 'Connected'`, `scopes_granted`, `account_label`, `token_expires_at`.
2. **Health** (`integration-health`, hourly): refreshes tokens and checks granted scopes. Maps problems to the existing UI states: `Token Expired`, `Permission Required`, `App Review Required`, `Error`.
3. **Collection** (`*-sync` on cron, or a webhook): for each `content_sources` row with `collection_status = 'Active'` and a matching provider:
   - read the cursor from the latest `ingestion_runs`
   - fetch pages until caught up
   - **upsert** `social_identities` on `(workspace_id, platform, platform_user_id)` and `comments` on `(workspace_id, content_source_id, external_comment_id)`
   - new comments get `processing_status = 'Pending Classification'` and a message on the `comment_classification` queue
   - write the run result; update `content_sources.last_collected_at` and `integrations.last_synced_at`.
4. **Idempotency**: upserts on natural keys mean retries and webhook + polling overlap never create duplicates.
5. **Errors**: exponential backoff (max 3 attempts per run); persistent auth errors flip the integration status; failures never delete data.
6. **Personal data**: only fields the UI uses are stored (handle, display name, public profile URL, avatar URL, comment text, likes, timestamps).

## 2. YouTube Data API v3

| Item | Plan |
|---|---|
| Sources | `content_sources` with `platform = 'YouTube'`; `external_content_id` = video ID |
| Auth | **API key** is enough for public comments on public videos _(approval D16)_. OAuth (`youtube.force-ssl`) only if held-for-review comments or moderation are needed later |
| Endpoints | `commentThreads.list` (`part=snippet,replies`, `videoId`, `order=time`, `maxResults=100`, `pageToken`); `comments.list` (`parentId`) when a thread has more replies than are embedded |
| Mapping | top-level comment → `comments` (`interaction_type = 'comment'`); replies → `interaction_type = 'reply'` with `parent_comment_id`. `authorChannelId.value` → `social_identities.platform_user_id`; `authorDisplayName` → `display_name`/`username`; `authorChannelUrl` → `public_profile_url`; `authorProfileImageUrl` → `avatar_url`; `textOriginal` → `comment_text`; `likeCount` → `like_count`; `publishedAt` → `published_at` |
| Incremental sync | `order=time`; stop paging when reaching a comment older than the cursor's `since` timestamp |
| Quota | Default project quota is 10,000 units/day; list calls cost about 1 unit per page. Budget: (active videos × pages per run × runs per day). Every 15 minutes for 50 videos ≈ 4,800 units/day. Back off to hourly for videos older than 30 days |
| Edge Function | `youtube-sync` |
| Secrets | `YOUTUBE_API_KEY` (Edge Function secret); Google OAuth client ID/secret only if OAuth is added |
| Compliance | YouTube API Services Terms: refresh or delete stored API data according to the policy's time limits (re-sync updates edits; deleted comments are removed on the next full sync) |

## 3. Meta Graph API (Instagram, Facebook, Meta Ads)

| Item | Plan |
|---|---|
| App | One Meta app owned by Channeliam's Meta Business account; **Business Verification and App Review** required for Advanced Access. This is the long-lead item, so start the paperwork first _(approval D17)_ |
| Auth | Facebook Login for Business (admin connects) → long-lived user token → **Page access tokens** for each in-scope Page; Instagram professional account linked to a Page |
| Likely permissions (confirm at implementation) | `pages_show_list`, `pages_read_engagement`, `pages_read_user_content` (Facebook comments), `pages_manage_metadata` (webhooks), `instagram_basic`, `instagram_manage_comments`, `business_management`; `ads_read` to list ad creatives for Meta Ads sources |
| Instagram | `content_sources.platform = 'Instagram'`, `external_content_id` = IG media ID. `GET /{ig-media-id}/comments` (fields: `id,text,timestamp,like_count,username,from,replies{…}`) |
| Facebook | `platform = 'Facebook'`, `external_content_id` = Page post ID. `GET /{post-id}/comments` (fields: `id,message,created_time,like_count,from,parent`) with a Page token |
| Meta Ads | `platform = 'Meta Ads'`, `source_type = 'Meta Campaign'`; `external_content_id` = the ad's effective object story (post) ID, read like a Facebook/Instagram post. `ads_read` resolves ad → story ID |
| Commenter identity | Facebook and Instagram return app- or page-scoped user IDs, and some fields may be withheld depending on permissions and user settings. Store whatever ID is returned as `platform_user_id`; when no stable ID is returned, the comment is kept but the identity is marked `Unmatched` and never researched. **Confirm the exact fields in the App Review sandbox before committing to identity resolution on Meta** |
| Real time | Webhooks: Page `feed` (comments) and Instagram `comments` fields → `meta-webhook` verifies `X-Hub-Signature-256`, then uses the same upsert path. `meta-sync` polling remains as reconciliation |
| Token lifecycle | Page tokens derived from a long-lived user token; `integration-health` detects expiry or revoked scopes → `Token Expired` / `Permission Required` |
| Edge Functions | `integration-oauth` (provider `facebook`/`instagram`/`meta_ads`), `meta-sync`, `meta-webhook` |
| Secrets | `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` (function secrets); Page/user tokens in Vault |

## 4. Gemini AI (classification and summaries)

| Item | Plan |
|---|---|
| Access | Gemini API **paid tier** (prompts not used for training), key in `GEMINI_API_KEY`; or Vertex AI if a Google Cloud project is preferred _(approval D12)_ |
| Models | Pinned model versions recorded in `ai_analyses.model`; a fast, inexpensive model for comment classification and a stronger model for profile research and summaries |
| Classification task | `classify-comments` reads up to N `Pending Classification` comments for one workspace; sends comment text, source title/type and platform; uses **structured output with a JSON schema** whose fields equal the `comments` classification columns: `category` (enum), `sentiment` (enum), `business_intent` (enum), `editorial_relevance` 0–100, `partnership/sponsorship/event/advisory_interest` booleans, `industry` (enum), `relevance_score` 0–100, `industry_keywords[]`, `suggested_opportunity`, `is_business_relevant`, `confidence`, `summary` |
| Validation | Output validated with Zod against the same enums; invalid output → `ai_analyses.status = 'failed'`, comment stays pending and is retried (max 3), then flagged |
| Writes | One `ai_analyses` row per comment (`task = comment_classification`, model, `prompt_version`, tokens); current values copied onto `comments` with `processing_status = 'Classified'` (or `Filtered Out` for `Irrelevant/Spam`) |
| Follow-on rules (in the DB) | Relevance ≥ `min_business_relevance_for_research`: ensure a `person_profile` exists for the identity (new profiles start `unverified`; similar names only create `Potential` candidates — approval D7), then `enqueue_profile_research`. Comments by already-linked profiles update `latest_interaction` through the view automatically |
| Prompt safety | Comment text is wrapped as quoted data with an instruction to ignore embedded instructions; the schema constrains output; the model cannot trigger any action beyond the fixed writes above |
| Cost control | Batch classification; daily per-workspace cap; skip re-classification unless the prompt version changes _(approval D24)_ |
| Profile summary | `ProfileIntelligenceSummary` generated at the end of research (`task = profile_summary`) and copied to `person_profiles.intelligence_summary` |

## 5. Public profile research

Goal: corroborate **who** a relevant commenter is (designation, company, industry, location) with citable public evidence. It never invents a title, and nothing is "verified" without a human.

```mermaid
flowchart TD
  J[research job dequeued] --> I[Inputs: identity handle/display name/bio,<br/>platform profile URL, comment text,<br/>known company & website, user-supplied URLs]
  I --> G[Gemini with Google Search grounding:<br/>'find public professional information']
  G --> S[Grounding sources: URLs + snippets]
  S --> F[Fetch allowed pages<br/>company site / leadership page<br/>SSRF-safe, https only]
  F --> X[Gemini structured extraction:<br/>attribute, value, evidence URL, quote, confidence]
  X --> R{Rules}
  R -->|evidence found| E[profile_evidence awaiting_review<br/>origin = ai_inference]
  R -->|nothing reliable| U[designation stays Unknown<br/>job = Manual review required]
  E --> V[profile → awaiting_review<br/>scores + summary updated]
```

| Item | Plan |
|---|---|
| Allowed sources _(approval D13)_ | Google Search grounding results; company websites and leadership pages; public professional directories that permit automated access; the platform profile itself; user-supplied URLs (recorded; fetched only if not ToS-restricted) |
| Not allowed | Scraping LinkedIn or any site whose terms prohibit automated access; private or login-walled content; inferring sensitive attributes |
| Matching to `EvidenceSourceType` | `Public social profile information`, `Company websites`, `Company leadership pages`, `Public professional directories`, `User-supplied URLs`, so the UI's source labels stay valid |
| Outputs | `profile_evidence` rows (each with URL + extracted description + confidence), `company_leadership_evidence` when a leadership page lists the person, `research_job_events` per stage, `ai_analyses` (`task = profile_research`), updated scores and `intelligence_summary`, optional company creation/link **as a suggestion** (evidence), never a silent merge |
| Fetch safety | DNS resolution with private/loopback/link-local/metadata ranges blocked; `https` only; 10 s timeout; 5 MB limit; HTML → text before sending to the model; respect `robots.txt` |
| Rate limits | Max concurrent jobs per workspace; daily cap; per-domain politeness delay |
| Edge Function | `research-profile` |

## 6. Future Channeliam CRM integration

The CRM stays a **separate system**. This app never reads from or writes to the CRM database; integration happens through an API that the CRM team exposes.

| Item | Plan |
|---|---|
| Direction | Push approved leads to the CRM; read back the CRM contact/lead ID |
| Trigger | `approve_lead_for_crm` sets `crm_sync_status = 'Approved for CRM'` and enqueues `crm_sync` (only once the integration is configured; until then it stays approved and visible as "Ready for sync") |
| Duplicate check | `crm-sync` calls the CRM's search endpoint (email/phone not available, so: name + company + social handles, mirroring today's `checkDuplicate`) → `Duplicate Detected` + `crm_duplicate_reason` + candidate `crm_external_id` for a human to confirm via `link_lead_to_crm_contact` |
| Push | Create contact + lead in the CRM with an **idempotency key = `qualified_leads.id`**; store the returned ID in `crm_external_id`; status → `Synced`; failures → `Sync Failed` with retry |
| Payload | Profile name, designation, company, location, suggested track, priority, verified evidence URLs, lead notes; no raw comments unless the CRM team asks |
| Back-sync (optional) | CRM webhook → `crm-webhook` Edge Function updates `qualified_leads.status` (`Contacted`/`Interested`/`Converted`) |
| Auth | Service-to-service API key or OAuth client credentials in Edge Function secrets; IP allow-listing if the CRM supports it |
| Prerequisites | CRM API contract (endpoints, fields, auth), test environment, owner on the CRM side |

The existing `CRMContactRecord` type and `DEMO_CRM_CONTACTS` remain in the demo implementation only. The production `crmSyncService.listExistingContacts()` returns an empty list (or calls the CRM search through `crm-sync`) until the CRM API exists.

## 7. Integration readiness checklist

| Integration | Needs from Channeliam before implementation |
|---|---|
| YouTube | Google Cloud project owned by Channeliam; API key restricted to the YouTube Data API; list of channels/videos to track; quota increase request if tracking more than ~50 active videos |
| Meta | Meta Business account; app created by an admin; Business Verification; App Review submission (screencasts from staging); Pages, IG accounts and ad accounts in scope |
| Gemini | Billing-enabled Google AI Studio or Vertex AI project; data-processing terms accepted; budget limit |
| Research | Approval of the allowed-sources list (D13) and retention rules |
| CRM | API contract and a test environment from the CRM team |
| Email | Sending domain + provider account (D19) |
