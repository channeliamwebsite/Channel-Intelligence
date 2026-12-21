-- =============================================================================
-- 0007 · AI and research
--        ai_analyses (append-only), research_jobs, research_job_events (append-only)
--        + deferred FKs: comments.classification_analysis_id,
--          profile_evidence.research_job_id / ai_analysis_id
--
-- Business rules:
--   * one active research job per profile (partial unique index; D11);
--   * AI output is history: ai_analyses rows are never edited or deleted;
--   * clients never write jobs directly: enqueue/retry go through 0012 functions,
--     the research worker (service role) advances status and writes events.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ai_analyses
-- -----------------------------------------------------------------------------
create table public.ai_analyses (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces(id) on delete cascade,
  target_type       public.ai_target_type not null,
  comment_id        uuid,
  person_profile_id uuid,
  company_id        uuid,
  task              public.ai_task not null,
  provider          text not null check (length(provider) between 1 and 50),
  model             text not null check (length(model) between 1 and 100),
  prompt_version    text not null check (length(prompt_version) between 1 and 50),
  status            text not null check (status in ('succeeded', 'failed')),
  summary           text check (length(summary) <= 10000),
  confidence        smallint check (confidence between 0 and 100),
  extracted_signals text[] not null default '{}',
  output            jsonb,
  error             text check (length(error) <= 5000),
  input_tokens      integer check (input_tokens >= 0),
  output_tokens     integer check (output_tokens >= 0),
  research_job_id   uuid,
  created_at        timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, comment_id)
    references public.comments (workspace_id, id) on delete cascade,
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete cascade,
  foreign key (workspace_id, company_id)
    references public.companies (workspace_id, id) on delete cascade,
  constraint ai_analyses_single_target check (
       (target_type = 'comment'        and comment_id is not null and person_profile_id is null and company_id is null)
    or (target_type = 'person_profile' and person_profile_id is not null and comment_id is null and company_id is null)
    or (target_type = 'company'        and company_id is not null and comment_id is null and person_profile_id is null)),
  constraint ai_analyses_task_matches_target check (
       (task = 'comment_classification' and target_type = 'comment')
    or (task in ('profile_research', 'profile_summary') and target_type = 'person_profile')
    or (task = 'company_research' and target_type = 'company')),
  constraint ai_analyses_failed_has_error check (status = 'succeeded' or error is not null)
);
create index ai_analyses_ws_comment_idx on public.ai_analyses (workspace_id, comment_id, created_at desc);
create index ai_analyses_ws_profile_idx on public.ai_analyses (workspace_id, person_profile_id, created_at desc);
create index ai_analyses_ws_company_idx on public.ai_analyses (workspace_id, company_id, created_at desc);
create index ai_analyses_ws_job_idx on public.ai_analyses (workspace_id, research_job_id);
create index ai_analyses_ws_created_idx on public.ai_analyses (workspace_id, created_at desc);   -- D24 usage counting
create trigger ai_analyses_append_only before update or delete on public.ai_analyses
  for each row execute function private.append_only();

alter table public.ai_analyses enable row level security;
grant select on public.ai_analyses to authenticated;   -- written by Edge Functions (service role) only
create policy ai_analyses_select on public.ai_analyses for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 2. research_jobs
-- -----------------------------------------------------------------------------
create table public.research_jobs (
  id                        uuid primary key default gen_random_uuid(),
  workspace_id              uuid not null references public.workspaces(id) on delete cascade,
  person_profile_id         uuid not null,
  social_identity_id        uuid,
  trigger_comment_id        uuid,
  status                    public.research_job_status not null default 'Research pending',
  current_stage             public.pipeline_stage not null default 'Business relevance filtering',
  business_relevance_passed boolean not null,
  attempts                  smallint not null default 0 check (attempts between 0 and 100),
  last_error                text check (length(last_error) <= 5000),
  sources_checked           public.evidence_source_type[] not null default '{}',
  requested_by              uuid references public.user_profiles(id) on delete set null,
  started_at                timestamptz,
  finished_at               timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete cascade,
  foreign key (workspace_id, social_identity_id)
    references public.social_identities (workspace_id, id) on delete set null (social_identity_id),
  foreign key (workspace_id, trigger_comment_id)
    references public.comments (workspace_id, id) on delete set null (trigger_comment_id),
  constraint research_jobs_failed_has_error check (status <> 'Research failed' or last_error is not null),
  constraint research_jobs_finished_order check (finished_at is null or started_at is null or finished_at >= started_at)
);
-- One active research job per profile (D11).
create unique index research_jobs_one_active_per_profile
  on public.research_jobs (workspace_id, person_profile_id)
  where status in ('Research pending', 'Research running');
create index research_jobs_ws_status_idx on public.research_jobs (workspace_id, status, updated_at desc);
create index research_jobs_ws_profile_idx on public.research_jobs (workspace_id, person_profile_id, created_at desc);
create index research_jobs_ws_identity_idx on public.research_jobs (workspace_id, social_identity_id);
create index research_jobs_ws_comment_idx on public.research_jobs (workspace_id, trigger_comment_id);
create index research_jobs_requested_by_idx on public.research_jobs (requested_by);
create trigger research_jobs_updated_at before update on public.research_jobs
  for each row execute function private.set_updated_at();

alter table public.research_jobs enable row level security;
grant select on public.research_jobs to authenticated;   -- enqueue/retry via RPC; worker = service role
create policy research_jobs_select on public.research_jobs for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 3. research_job_events (ResearchHistoryEntry)
-- -----------------------------------------------------------------------------
create table public.research_job_events (
  id              bigint generated always as identity primary key,
  workspace_id    uuid not null references public.workspaces(id) on delete cascade,
  research_job_id uuid not null,
  stage           public.pipeline_stage not null,
  status          public.research_job_status not null,
  message         text not null check (length(message) between 1 and 2000),
  evidence_added  smallint check (evidence_added >= 0),
  actor_id        uuid references public.user_profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  foreign key (workspace_id, research_job_id)
    references public.research_jobs (workspace_id, id) on delete cascade
);
create index research_job_events_job_idx on public.research_job_events (workspace_id, research_job_id, created_at desc);
create index research_job_events_actor_idx on public.research_job_events (actor_id);
create trigger research_job_events_append_only before update or delete on public.research_job_events
  for each row execute function private.append_only();

alter table public.research_job_events enable row level security;
grant select on public.research_job_events to authenticated;
create policy research_job_events_select on public.research_job_events for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 4. Deferred foreign keys (provenance links)
-- -----------------------------------------------------------------------------
alter table public.ai_analyses
  add constraint ai_analyses_research_job_fk foreign key (workspace_id, research_job_id)
    references public.research_jobs (workspace_id, id) on delete set null (research_job_id);

alter table public.comments
  add constraint comments_classification_analysis_fk foreign key (workspace_id, classification_analysis_id)
    references public.ai_analyses (workspace_id, id) on delete set null (classification_analysis_id);
create index comments_ws_analysis_idx on public.comments (workspace_id, classification_analysis_id);

alter table public.profile_evidence
  add constraint profile_evidence_research_job_fk foreign key (workspace_id, research_job_id)
    references public.research_jobs (workspace_id, id) on delete set null (research_job_id),
  add constraint profile_evidence_ai_analysis_fk foreign key (workspace_id, ai_analysis_id)
    references public.ai_analyses (workspace_id, id) on delete set null (ai_analysis_id);
create index profile_evidence_ws_job_idx on public.profile_evidence (workspace_id, research_job_id);
create index profile_evidence_ws_analysis_idx on public.profile_evidence (workspace_id, ai_analysis_id);
