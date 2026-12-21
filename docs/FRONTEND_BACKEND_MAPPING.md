# Channeliam Audience Intelligence — Frontend ↔ Backend Mapping

_Status (2026-12-21): **implemented** behind `VITE_DATA_SOURCE=supabase` (demo stays the default); what was built and tested is in [FRONTEND_SUPABASE_INTEGRATION_REPORT.md](FRONTEND_SUPABASE_INTEGRATION_REPORT.md), and §5 below lists where the build differs from this plan. Originally a proposal. Built from a full read of `src/` (13 routes, all pages, `AppShell`, `CommentDetailDrawer`, every service method, type and demo data file). Table, view and RPC names refer to [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)._

Conventions: `W` = the active workspace ID (from `AuthProvider`). Every query is filtered `workspace_id = W`, and RLS enforces it again. "RPC" means `supabase.rpc(...)`.

---

## 1. Routes → data and actions

### `/dashboard` — Dashboard
| UI element | Today | Backend |
|---|---|---|
| KPI cards, comment trend, professional distribution, lead sources, industry mix, top content, lead funnel, verification performance, platform leads | `analyticsService.getAnalytics({platform, dateRange})` | RPC `get_dashboard_analytics(W, platform, range)` → `DashboardAnalytics` JSON (single round trip) |
| Platform filter, date range buttons (All / 7d / 14d / 30d) | state | RPC parameters |
| Profile metrics, recent verification history, research jobs, companies | `personProfileService.getMetrics/listAll`, `verificationService.getHistory`, `researchJobService.listAll`, `companyService.listAll` | RPC `get_profile_metrics(W)`; `verification_events` (limit 5); `v_research_jobs` (limit 5); `companies` count |

### `/comments` — Comment Intelligence
| UI element | Today | Backend |
|---|---|---|
| Table with filters, sort, pagination (12/page) | `commentService.query(filters, page, sort)` | `v_comments` with `.eq/.ilike/.textSearch`, `.order()`, `.range()`, `count: 'exact'` |
| Filters: search, platform, source, category, relevance, sentiment, processing status, date range (24h/7d/14d/30d), identity, commenter | `CommentFilterParams` | `search` → `search` tsvector (`websearch`); others → column equality; date → `published_at >= now() - interval`; `commenterId` → `commenter_id` (view) |
| Sort: createdAt, relevanceScore, likes, platform | `CommentSortField` | `published_at`, `relevance_score`, `like_count`, `platform` |
| Summary cards | `commentService.getSummaryMetrics()` | RPC `get_comment_summary(W)` |
| Deep links `?sourceId`, `?commentId`, `?identityId` | URL params | unchanged; IDs become UUIDs |
| Export CSV | client `exportToCsv` of current rows | unchanged (exports the filtered result set; large exports page through the API and log via `log_export`) |
| **Comment drawer** → mark relevant / not relevant | `commentService.setRelevance` | RPC `set_comment_relevance(comment_id, relevant)` |
| Drawer → related comments | `commentService.getRelatedComments` | `v_comments` where same `social_identity_id` or same `commenter_id` or parent/child |
| Drawer → link candidate identity | `socialIdentityService.linkIdentityToProfile(…, 'Manually linked')` | RPC `link_social_identity(identity_id, profile_id, 'Manually linked', note)` |
| Drawer → add to leads | `leadService.createOrGetLeadFromProfile` | RPC `create_or_get_lead(profile_id, null)` |
| Drawer → identity, profile, source, lead lookups | `getById` calls | single `v_comments` row + `v_social_identities` / `v_person_profiles` by ID |

### `/profiles` — Profile Intelligence
| UI element | Today | Backend |
|---|---|---|
| Table with 10 filters, 6 sort fields, pagination | `personProfileService.query` | `v_person_profiles` with filters: search (tsvector + trigram), `professional_category`, `company_name ilike`, `industry`, `location ilike`, platform (`platforms @> {X}`), `professional_score/opportunity_score/evidence_confidence >=`, `verification_status`; sort on the same columns + `total_comments`, `latest_interaction` |
| Metric cards | `getMetrics()` | RPC `get_profile_metrics(W)` |
| Export CSV | client | unchanged |

### `/profiles/:id` — Profile Detail
| Action | Today | Backend |
|---|---|---|
| Load profile, identities, comments, evidence, lead, potential matches, sources | multiple `getBy*` | `v_person_profiles` by ID; `v_social_identities where person_profile_id = id`; `v_social_identities where candidate_profile_id = id and match_status = 'Potential'`; `v_comments where commenter_id = id`; `profile_evidence`; `v_qualified_leads where person_profile_id = id`; `research_notes` |
| Edit profile (modal) | `updateProfile` | `update person_profiles` (column grants) — trigger writes `verification_events` `Edited` |
| Mark human verified | `verificationService.reviewProfile('Approved')` | RPC `review_profile(id, 'Approved', note)` |
| Mark not relevant | `updateProfile({isBusinessRelevant:false, leadPriority:'D'})` | `update person_profiles set is_business_relevant = false, recommended_priority = 'D'` |
| Add to qualified leads | `createOrGetLeadFromProfile` | RPC `create_or_get_lead` |
| Add research URL & note | `addResearchNote(note, url)` | RPC `add_research_note(profile_id => id, note, url)` (creates `User-supplied URLs` evidence when a URL is given) |
| Run profile research (today a simulation) | `runSimulatedProfileResearch` | RPC `enqueue_profile_research(id)`; the UI shows the job state via Realtime instead of a 1-second fake delay |
| Verify evidence item | `evidenceService.verifyEvidenceItem(id, 'human_verified')` | RPC `verify_evidence(evidence_id, 'human_verified')` |
| Link potential identity / unlink identity | `linkIdentityToProfile` / `unlinkIdentity` | RPCs `link_social_identity` / `unlink_social_identity` |

### `/companies` and `/companies/:id`
| Action | Today | Backend |
|---|---|---|
| List with search + industry filter | `companyService.listAll(filters)` (hydrates every company) | `companies` + counts from `v_companies` (profiles, identities, interactions, leads) |
| Detail with associated profiles, identities, comments, leads, leadership evidence, research history | `getById` → `CompanyWithStats` | RPC `get_company_detail(id)` (one JSON) or parallel view queries |
| Add research entry | `addResearchEntry(summary, url)` | RPC `add_research_note(company_id => id, note, url)` |

### `/research` — Research Queue
| Action | Today | Backend |
|---|---|---|
| Pipeline counters | `getPipelineCounts()` | RPC `get_pipeline_counts(W)` |
| Job list with status filter, expandable history | `listAll()` | `v_research_jobs` (filter `status`) + `research_job_events` per expanded job; Realtime subscription on both |
| Run demo research / retry failed | `runDemoJob` / `retryFailedJob` | RPC `retry_research_job(job_id)` (re-queues; the worker runs it). In the demo workspace, a `run_demo_research` RPC keeps today's instant simulation |

### `/leads` — Qualified Leads & CRM Transfer
| Action | Today | Backend |
|---|---|---|
| List with search, priority, status, CRM-status filters | `leadService.listAll()` + client filtering | `v_qualified_leads` with server filters and pagination |
| Change status | `updateStatus` | `update qualified_leads set status` (column grant; trigger enforces the verified rule) |
| Assign | `assignLead(name)` | `update qualified_leads set assigned_to = <member user_id>`; dropdown from `list_workspace_members(W)` |
| Notes panel: list / add | `addNote` | `lead_notes` select / insert (`author_id = auth.uid()`) |
| Verify inline | `reviewProfile('Approved')` | RPC `review_profile` |
| Approve for CRM | `crmSyncService.approveForCrmTransfer` | RPC `approve_lead_for_crm(lead_id)` → returns `{status, message, existing_contact?}` like today |
| Link to existing CRM contact | `linkToExistingCrmContact(crmId)` | RPC `link_lead_to_crm_contact(lead_id, crm_external_id)` |
| Export CSV | client | unchanged |

### `/verification` — Human Verification Queue
| Action | Today | Backend |
|---|---|---|
| Pending tab | `verificationService.getQueue()` | `v_verification_queue` (+ evidence, identities, comments per card — batched with `in(...)`) |
| History tab | `getHistory()` | `verification_events` joined with profile name and reviewer name, paginated |
| Approve / Reject / Mark Uncertain / Request Research (with optional note) | `reviewProfile(action, note)` | RPC `review_profile(profile_id, action, note)` |
| Edit info (modal) | `updateProfile` | `update person_profiles` (column grants) |

### `/analytics` — Performance Analytics
| Action | Today | Backend |
|---|---|---|
| Charts and tables with platform + date filters | `getAnalytics` | RPC `get_dashboard_analytics` (same RPC as the Dashboard) |
| Export report | client CSV of `topContent` | unchanged |

### `/sources` — Content Sources
| Action | Today | Backend |
|---|---|---|
| List with search, platform, status filters + summary cards | `listAll()` | `v_content_sources` (+ last `ingestion_runs` per source for "last snapshot") |
| Add source | `addSource` | `insert content_sources` (analyst+); `url` checked by the DB constraint |
| Edit source | `updateSource` | `update content_sources` |
| Enable / disable | `toggleSourceStatus` | `update content_sources set collection_status` |
| "View comments" | navigate `/comments?sourceId=` | unchanged |
| _(new, optional)_ Sync now | — | invoke `youtube-sync` / `meta-sync` for one source |

### `/integrations` — Integrations
| Action | Today | Backend |
|---|---|---|
| Status cards | `workspaceService.getIntegrations()` (static seed) | Static catalog in code (name, description, permissions, phase note) merged with `integrations` rows (status, detail, last sync) |
| _(new)_ Connect / disconnect | — | `integration-oauth` Edge Function (admin) |

### `/settings` — Settings
| Action | Today | Backend |
|---|---|---|
| Workspace settings form | `getSettings` / `updateSettings` | `select/update workspaces` (settings columns; owner/admin) |
| Team list | `TEAM_MEMBERS` constant | RPC `list_workspace_members(W)` |
| _(new)_ Invite member / change role / remove | — | `invite-member` Edge Function; RPCs `set_member_role`, `remove_member` |
| Reset demo data | `workspaceService.resetDemoData()` | RPC `reset_demo_workspace(W)`; hidden unless `workspaces.is_demo` |

### `AppShell` (every page)
| Element | Today | Backend |
|---|---|---|
| Global search (profiles, identities, companies, comments, leads) | `analyticsService.globalSearch(q)` | RPC `search_workspace(W, q)` (debounced; trigram + full-text) |
| Notifications bell, mark one / all read | `getNotifications`, `markNotificationRead`, `markAllNotificationsRead` | `notifications where recipient_id = me`; RPC `mark_notifications_read(ids)`; Realtime `INSERT` subscription |
| Sidebar badges (research, verification counts) | service counts | `get_profile_metrics` / `get_pipeline_counts` (cached) |
| Workspace menu | `getSettings().workspaceName` | memberships of the current user (`workspace_members` + `workspaces`); workspace switcher if more than one |
| User menu (avatar, name, role) | `CURRENT_ANALYST` | `user_profiles` + `workspace_members.role`; **Sign out** added |
| "Reset demo data" | `resetDemoData` | as Settings |

## 2. Service methods → backend (complete)

| Service.method | Backend |
|---|---|
| `personProfileService.query / listAll / getById / getMetrics` | `v_person_profiles` (paged) / avoid `listAll` / by ID / RPC `get_profile_metrics` |
| `personProfileService.updateProfile` | `update person_profiles` (column grants) |
| `personProfileService.addResearchNote` | RPC `add_research_note` |
| `personProfileService.runSimulatedProfileResearch` | RPC `enqueue_profile_research` (demo workspace: `run_demo_research`) |
| `evidenceService.getByProfileId / addEvidence / verifyEvidenceItem` | `profile_evidence` select / pipeline + RPC `add_research_note` / RPC `verify_evidence` |
| `verificationService.getQueue / getHistory / reviewProfile` | `v_verification_queue` / `verification_events` / RPC `review_profile` |
| `commentService.query / listAll / getById / getByProfileId / getBySocialIdentityId / getRelatedComments / getSummaryMetrics / setRelevance` | `v_comments` (paged, by ID, by `commenter_id`, by `social_identity_id`, related) / RPC `get_comment_summary` / RPC `set_comment_relevance` |
| `aiAnalysisService.listAll / getForTarget` | `ai_analyses` by target |
| `contentSourceService.listAll / getById / addSource / updateSource / toggleSourceStatus` | `v_content_sources` / `content_sources` insert & update |
| `companyService.listAll / getById / addResearchEntry` | `companies` + `v_companies` / RPC `get_company_detail` / RPC `add_research_note` |
| `socialIdentityService.listAll / getById / getByProfileId / getPotentialMatchesForProfile / getUnmatchedIdentities` | `v_social_identities` (by ID, by profile, by candidate + `Potential`, by status) |
| `socialIdentityService.linkIdentityToProfile / unlinkIdentity` | RPCs `link_social_identity` / `unlink_social_identity` |
| `leadService.listAll / getById / getByProfileId` | `v_qualified_leads` |
| `leadService.createOrGetLeadFromProfile` | RPC `create_or_get_lead` |
| `leadService.updateStatus / updatePriority / assignLead` | `update qualified_leads` (column grants) |
| `leadService.addNote` | `insert lead_notes` |
| `crmSyncService.listExistingContacts` | none until the CRM API exists (returns `[]`) |
| `crmSyncService.checkDuplicate / approveForCrmTransfer / linkToExistingCrmContact` | inside RPC `approve_lead_for_crm` / same / RPC `link_lead_to_crm_contact` |
| `researchJobService.listAll / getPipelineCounts / runDemoJob / retryFailedJob / enqueueProfileResearch` | `v_research_jobs` / RPC `get_pipeline_counts` / RPC `retry_research_job` / same / RPC `enqueue_profile_research` |
| `analyticsService.getAnalytics / globalSearch` | RPCs `get_dashboard_analytics` / `search_workspace` |
| `workspaceService.getNotifications / markNotificationRead / markAllNotificationsRead` | `notifications` / RPC `mark_notifications_read` |
| `workspaceService.getIntegrations` | catalog + `integrations` |
| `workspaceService.getSettings / updateSettings / resetDemoData` | `workspaces` / `workspaces` / RPC `reset_demo_workspace` |
| `demoRepository.subscribe` / `useRepositoryVersion` | TanStack Query invalidation + Realtime |

## 3. Types → tables (field level)

Only differences are listed; fields not mentioned map 1:1 by snake_case name.

| TS type.field | Database | Notes |
|---|---|---|
| all `id` | `uuid` | demo IDs mapped by the seed |
| `PersonProfile.username` | `person_profiles.primary_handle` | |
| `PersonProfile.companyName` | `v_person_profiles.company_name` = `coalesce(companies.name, company_name_unlinked, 'Unknown')` | |
| `PersonProfile.socialLinks` | derived from linked `social_identities.public_profile_url` | |
| `PersonProfile.platforms / totalComments / firstInteraction / latestInteraction` | derived in `v_person_profiles` | |
| `PersonProfile.leadPriority` | `recommended_priority` | D9 |
| `PersonProfile.verifiedBy` | `verified_by` uuid → name via join | was a name string |
| `PersonProfile.researchNotes` | `research_notes where person_profile_id` | |
| `PersonProfile.intelligenceSummary` | `intelligence_summary` jsonb | |
| `PersonProfile.isDemoData` / `Company.isDemoData` | removed; `workspaces.is_demo` | type change |
| `SocialIdentity.avatar` | `avatar_url` | |
| `SocialIdentity.firstSeenAt / lastSeenAt / interactionCount` | derived in `v_social_identities` | |
| `Comment.platform` | derived from `content_sources.platform` | |
| `Comment.commenterId` | derived: `social_identities.person_profile_id` | |
| `Comment.signals.*` | flat columns `business_intent`, `editorial_relevance`, `*_interest` | `signals.businessIntent` = `business_intent` (stored once) |
| `Comment.industryClassification` | `industry` | |
| `Comment.likes` | `like_count` | |
| `Comment.createdAt` | `published_at` | `created_at` is the DB insert time |
| `Comment.relatedCommentIds` | derived (same identity/profile/thread) | |
| `Comment.processingStatus` | `processing_status` | + `Pending Classification` (D5) |
| `ContentSource.commentsCollected` | derived in `v_content_sources` | |
| `Company.researchHistory` | `research_notes where company_id` | `summary` → `note`, `recordedBy` → `created_by` |
| `Company.leadershipEvidence` | `company_leadership_evidence` | `profileId` → `person_profile_id` |
| `ProfessionalEvidence.researchTimestamp` | `researched_at` | |
| `ResearchNoteEntry.addedBy` | `created_by` uuid → name | |
| `QualifiedLead.professionalScore / opportunityScore / evidenceConfidence` | derived from the profile in `v_qualified_leads` | D8 |
| `QualifiedLead.assignedTo` | `assigned_to` uuid → name | was a name string |
| `QualifiedLead.crmApprovedBy` | `crm_approved_by` uuid → name | |
| `QualifiedLead.suggestedChanneliamTrack` | `suggested_track` | |
| `QualifiedLead.notes` | `lead_notes` | `author` → `author_id` → name |
| `ResearchJob.profileId` | `person_profile_id` | |
| `ResearchJob.evidenceExtractedCount` | derived | |
| `ResearchJob.history` | `research_job_events` | `timestamp` → `created_at` |
| `VerificationLogEntry.profileName / reviewer` | joined from `person_profiles` / `user_profiles` | |
| `VerificationLogEntry.timestamp` | `created_at` | |
| `NotificationItem.targetRoute / read` | `link_path` / `read_at is not null` | per recipient |
| `IntegrationItem.name / description / category / requiredPermissions / phaseNote` | frontend catalog constant | not stored |
| `IntegrationItem.status / configurationStatus / lastSyncedAt` | `integrations.status / status_detail / last_synced_at` | |
| `AIAnalysisRecord.targetType 'profile'` | `ai_target_type 'person_profile'` | |
| `AIAnalysisRecord.modelLabel / analyzedAt` | `model` / `created_at` | |
| `CRMContactRecord` | none (external CRM) | demo only |
| `WorkspaceSettings.*` | `workspaces.*` columns | |
| `CURRENT_ANALYST`, `TEAM_MEMBERS` | `user_profiles` + `workspace_members` | |

## 4. Frontend changes this requires (no redesign)

1. Add `lib/supabase.ts`, generated `database.types.ts`, `AuthProvider`, a login page and a route guard; add **Sign out** to the existing user menu.
2. Make the `I*Service` interfaces async and add Supabase implementations beside the demo ones, selected per domain by a flag.
3. Small type changes: user references (`assignedTo`, `author`, `reviewer`, `verifiedBy`, `addedBy`, `recordedBy`, `crmApprovedBy`) become `{ id, name }` or keep `name` and add `…Id`; remove `isDemoData`; add `Pending Classification`; drop `CRMContactRecord` from production paths.
4. Replace `listAll()`-and-filter-in-browser usages (Leads, Research Queue, Companies, AppShell maps) with paged, filtered queries and joined views.
5. Replace the simulated research delay with job-state display (Realtime).
6. Loading, error and empty states per [PRODUCTION_READINESS.md §4](PRODUCTION_READINESS.md).
7. Integrations: static catalog + live status; Connect buttons for admins.
8. Settings: Team section from `list_workspace_members` + Invite.
9. Avatars from the Storage bucket instead of bundled JPEGs.

## 5. As built (2026-12-21)

The integration follows this mapping, with these differences:

1. **Services stay synchronous for reads.** Instead of making every `I*Service` async, `LiveDataProvider` loads each domain with TanStack Query (key `['ws', workspaceId, domain]`), and `assembleState()` fills the existing in-memory store. The store is never persisted in live mode. Pages keep reading through the existing services.
2. **All writes go through `src/services/actions.ts`.**
   - In demo mode it calls the old services.
   - In live mode it calls `src/backend/api.ts`: an RPC, or a column the database grants to clients.
   - It then invalidates the affected domains.
   - The 32 write locations and their backend calls are listed in the integration report, §4.
3. **User references** keep their display names, and `Lead.assignedToId` was added. `isDemoData` stays on the types and is `false` for live rows.
4. **Paging.** Reads are paged at 1,000 rows, up to 20,000 per domain. Filtering is still done in the browser, which is enough at current volumes. Server-side paging and filters remain a later step.
5. **Research.** Live mode queues a job (`enqueue_profile_research`) instead of simulating one. Jobs wait for the research worker.
6. **Settings → Team.** Implemented as `LiveTeamPanel`: members from `list_workspace_members`, role change, removal, invitations (no email sent) and revoke.
7. **Not done yet.** Realtime invalidation, avatars from Storage, and Connect buttons on Integrations.
8. **CRM contacts.** `CRMContactRecord` stays demo-only. Live mode uses an empty list.
