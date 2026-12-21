-- =============================================================================
-- 0006 · People and companies
--        companies, person_profiles, profile_evidence,
--        company_leadership_evidence, research_notes
--        + the deferred social_identities -> person_profiles foreign keys
--
-- Business rules enforced here:
--   * "human_verified" can only be set by a signed-in person inside an authorised
--     workflow function (review_profile / verify_evidence, 0012). The AI pipeline
--     and Edge Functions (service role) can never verify anything.
--   * AI-created evidence has no human creator: (origin = 'ai_inference') = (created_by is null),
--     which is what the "analysts cannot approve their own evidence" rule checks.
--   * Evidence provenance (origin, creator, URL, value) is immutable after insert.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. companies
-- -----------------------------------------------------------------------------
create table public.companies (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces(id) on delete cascade,
  name               text not null check (length(name) between 1 and 300),
  website            text check (website ~* '^https?://' and length(website) <= 2048),
  industry           public.industry not null default 'Unknown',
  location           text not null default 'Unknown' check (length(location) <= 300),
  description        text not null default '' check (length(description) <= 10000),
  employee_range     text check (length(employee_range) <= 50),
  business_relevance public.relevance_level not null default 'Low',
  created_by         uuid default auth.uid() references public.user_profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (workspace_id, id)
);
create index companies_ws_industry_idx on public.companies (workspace_id, industry);
create index companies_name_trgm_idx on public.companies using gin (name extensions.gin_trgm_ops);
create unique index companies_ws_website_key on public.companies (workspace_id, lower(website)) where website is not null;
create index companies_created_by_idx on public.companies (created_by);
create trigger companies_updated_at before update on public.companies
  for each row execute function private.set_updated_at();

alter table public.companies enable row level security;
grant select on public.companies to authenticated;
grant insert (workspace_id, name, website, industry, location, description, employee_range, business_relevance)
  on public.companies to authenticated;
grant update (name, website, industry, location, description, employee_range, business_relevance)
  on public.companies to authenticated;
grant delete on public.companies to authenticated;
create policy companies_select on public.companies for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy companies_insert on public.companies for insert to authenticated
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[])));
create policy companies_update on public.companies for update to authenticated
  using ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[])))
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[])));
create policy companies_delete on public.companies for delete to authenticated
  using ((select private.is_admin(workspace_id)));

-- -----------------------------------------------------------------------------
-- 2. person_profiles
-- -----------------------------------------------------------------------------
create table public.person_profiles (
  id                         uuid primary key default gen_random_uuid(),
  workspace_id               uuid not null references public.workspaces(id) on delete cascade,
  full_name                  text not null check (length(full_name) between 1 and 300),
  primary_handle             text check (length(primary_handle) <= 200),
  avatar_url                 text check (avatar_url ~* '^https?://' and length(avatar_url) <= 2048),
  designation                text not null default 'Unknown' check (length(designation) between 1 and 300),
  professional_category      public.professional_category not null default 'Unknown',
  recommended_classification public.professional_category not null default 'Unknown',
  company_id                 uuid,
  company_name_unlinked      text check (length(company_name_unlinked) <= 300),
  industry                   public.industry not null default 'Unknown',
  location                   text not null default 'Unknown' check (length(location) <= 300),
  website                    text check (website ~* '^https?://' and length(website) <= 2048),
  professional_score         smallint not null default 0 check (professional_score between 0 and 100),
  opportunity_score          smallint not null default 0 check (opportunity_score between 0 and 100),
  evidence_confidence        smallint not null default 0 check (evidence_confidence between 0 and 100),
  verification_status        public.verification_status not null default 'unverified',
  verified_by                uuid references public.user_profiles(id) on delete set null,
  verified_at                timestamptz,
  is_business_relevant       boolean not null default false,
  recommended_priority       public.lead_priority not null default 'D',
  intelligence_summary       jsonb not null default '{}'::jsonb,
  search                     tsvector generated always as (
    to_tsvector('simple'::regconfig,
      full_name || ' ' || coalesce(primary_handle, '') || ' ' || designation || ' ' || location)) stored,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, company_id)
    references public.companies (workspace_id, id) on delete set null (company_id),
  constraint person_profiles_company_xor check (not (company_id is not null and company_name_unlinked is not null)),
  -- verified_by may later become null if that user account is deleted; verified_at stays.
  constraint person_profiles_verified_has_time check (verification_status <> 'human_verified' or verified_at is not null),
  constraint person_profiles_summary_shape check (
    jsonb_typeof(intelligence_summary) = 'object'
    and (intelligence_summary = '{}'::jsonb
         or intelligence_summary ?& array['professionalRelevance', 'businessRelevance', 'potentialOpportunities',
                                          'recommendedFollowUp', 'evidenceQuality', 'aiConfidenceNote']))
);
create index person_profiles_ws_status_idx on public.person_profiles (workspace_id, verification_status);
create index person_profiles_ws_company_idx on public.person_profiles (workspace_id, company_id);
create index person_profiles_ws_category_idx on public.person_profiles (workspace_id, professional_category);
create index person_profiles_ws_industry_idx on public.person_profiles (workspace_id, industry);
create index person_profiles_ws_opp_idx on public.person_profiles (workspace_id, opportunity_score desc);
create index person_profiles_ws_prof_idx on public.person_profiles (workspace_id, professional_score desc);
create index person_profiles_ws_conf_idx on public.person_profiles (workspace_id, evidence_confidence desc);
create index person_profiles_search_idx on public.person_profiles using gin (search);
create index person_profiles_name_trgm_idx on public.person_profiles using gin (full_name extensions.gin_trgm_ops);
create index person_profiles_verified_by_idx on public.person_profiles (verified_by);
create trigger person_profiles_updated_at before update on public.person_profiles
  for each row execute function private.set_updated_at();

-- Only review_profile() (a signed-in human) may make a profile human_verified.
create or replace function private.guard_profile_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.verification_status = 'human_verified'
     and (tg_op = 'INSERT' or old.verification_status is distinct from 'human_verified')
     and not (private.in_workflow(array['review_profile']) and (select auth.uid()) is not null) then
    raise exception 'Only a reviewer can verify a profile (review_profile)' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger person_profiles_guard_verification before insert or update of verification_status
  on public.person_profiles for each row execute function private.guard_profile_verification();

-- Before a profile disappears, release its identities (keeps their match check valid).
create or replace function private.release_profile_identities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.social_identities
  set person_profile_id = null, candidate_profile_id = null, match_status = 'Unmatched',
      match_note = 'Linked profile was deleted', matched_by = null, matched_at = null
  where workspace_id = old.workspace_id
    and (person_profile_id = old.id or candidate_profile_id = old.id);
  return old;
end;
$$;
create trigger person_profiles_release_identities before delete on public.person_profiles
  for each row execute function private.release_profile_identities();
revoke all on function private.release_profile_identities() from public, anon, authenticated;

alter table public.person_profiles enable row level security;
grant select on public.person_profiles to authenticated;
-- Editable fields only (SECURITY_PLAN §4.3). Status, scores and the summary are workflow/pipeline columns.
grant update (full_name, primary_handle, designation, professional_category, company_id, company_name_unlinked,
              industry, location, website, is_business_relevant, recommended_priority)
  on public.person_profiles to authenticated;
create policy person_profiles_select on public.person_profiles for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy person_profiles_update on public.person_profiles for update to authenticated
  using ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[])))
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[])));
-- No INSERT (pipeline) and no DELETE (erase_person) for clients.

-- Deferred from 0005: identities point at profiles of the same workspace only.
alter table public.social_identities
  add constraint social_identities_profile_fk foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete set null (person_profile_id),
  add constraint social_identities_candidate_fk foreign key (workspace_id, candidate_profile_id)
    references public.person_profiles (workspace_id, id) on delete set null (candidate_profile_id);

-- -----------------------------------------------------------------------------
-- 3. profile_evidence
-- -----------------------------------------------------------------------------
create table public.profile_evidence (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references public.workspaces(id) on delete cascade,
  person_profile_id     uuid not null,
  attribute_name        text not null check (length(attribute_name) between 1 and 200),
  extracted_value       text not null check (length(extracted_value) between 1 and 2000),
  evidence_url          text not null check (evidence_url ~* '^https?://' and length(evidence_url) <= 2048),
  source_type           public.evidence_source_type not null,
  extracted_description text not null default '' check (length(extracted_description) <= 10000),
  confidence            smallint not null check (confidence between 0 and 100),
  verification_status   public.verification_status not null default 'awaiting_review',
  origin                public.evidence_origin not null,
  research_job_id       uuid,                    -- composite FK added in 0007
  ai_analysis_id        uuid,                    -- composite FK added in 0007
  created_by            uuid references public.user_profiles(id) on delete set null,
  reviewed_by           uuid references public.user_profiles(id) on delete set null,
  reviewed_at           timestamptz,
  researched_at         timestamptz not null default now(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete cascade,
  -- AI evidence never has a human creator; human evidence always has one at insert time.
  -- (created_by may later be nulled only by deleting that user account, see guard below.)
  constraint profile_evidence_reviewed_has_time check (verification_status in ('awaiting_review', 'unverified') or reviewed_at is not null),
  constraint profile_evidence_user_supplied_source check (origin <> 'user_supplied' or source_type = 'User-supplied URLs')
);
create index profile_evidence_ws_profile_idx on public.profile_evidence (workspace_id, person_profile_id, researched_at desc);
create index profile_evidence_ws_status_idx on public.profile_evidence (workspace_id, verification_status);
create index profile_evidence_created_by_idx on public.profile_evidence (created_by);
create index profile_evidence_reviewed_by_idx on public.profile_evidence (reviewed_by);
create trigger profile_evidence_updated_at before update on public.profile_evidence
  for each row execute function private.set_updated_at();

create or replace function private.guard_evidence()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Provenance: AI evidence has no human author; human evidence must have one.
    if (new.origin = 'ai_inference') <> (new.created_by is null) then
      raise exception 'AI evidence has no human creator; human evidence must record its creator'
        using errcode = 'check_violation';
    end if;
    -- Nothing is born verified, and no one but a reviewer workflow creates "human_verified" origin.
    if new.verification_status = 'human_verified' or new.origin = 'human_verified' then
      if not (private.in_workflow(array['review_profile', 'verify_evidence']) and (select auth.uid()) is not null) then
        raise exception 'Evidence cannot be created as verified' using errcode = 'insufficient_privilege';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE: provenance is immutable (created_by may only be nulled by user deletion).
  if new.origin is distinct from old.origin
     or new.person_profile_id is distinct from old.person_profile_id
     or new.evidence_url is distinct from old.evidence_url
     or new.extracted_value is distinct from old.extracted_value
     or (new.created_by is distinct from old.created_by and new.created_by is not null) then
    raise exception 'Evidence provenance is immutable' using errcode = 'insufficient_privilege';
  end if;
  -- AI cannot verify: any review decision needs a signed-in human in a verification workflow.
  if new.verification_status is distinct from old.verification_status
     and new.verification_status in ('human_verified', 'rejected', 'uncertain')
     and not (private.in_workflow(array['review_profile', 'verify_evidence']) and (select auth.uid()) is not null) then
    raise exception 'Only a reviewer can verify evidence (verify_evidence / review_profile)'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger profile_evidence_guard before insert or update on public.profile_evidence
  for each row execute function private.guard_evidence();

alter table public.profile_evidence enable row level security;
grant select on public.profile_evidence to authenticated;   -- writes: add_research_note / verify_evidence / pipeline
create policy profile_evidence_select on public.profile_evidence for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 4. company_leadership_evidence
-- -----------------------------------------------------------------------------
create table public.company_leadership_evidence (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references public.workspaces(id) on delete cascade,
  company_id          uuid not null,
  person_profile_id   uuid,
  executive_name      text not null check (length(executive_name) between 1 and 300),
  claimed_role        text not null check (length(claimed_role) between 1 and 300),
  source_type         public.evidence_source_type not null,
  source_url          text not null check (source_url ~* '^https?://' and length(source_url) <= 2048),
  confidence          smallint not null check (confidence between 0 and 100),
  verification_status public.verification_status not null default 'awaiting_review',
  reviewed_by         uuid references public.user_profiles(id) on delete set null,
  reviewed_at         timestamptz,
  observed_at         timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, company_id)
    references public.companies (workspace_id, id) on delete cascade,
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete set null (person_profile_id)
);
create index leadership_evidence_ws_company_idx on public.company_leadership_evidence (workspace_id, company_id);
create index leadership_evidence_ws_profile_idx on public.company_leadership_evidence (workspace_id, person_profile_id);
create index leadership_evidence_reviewed_by_idx on public.company_leadership_evidence (reviewed_by);
create trigger leadership_evidence_updated_at before update on public.company_leadership_evidence
  for each row execute function private.set_updated_at();

create or replace function private.guard_leadership_evidence()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.verification_status in ('human_verified', 'rejected', 'uncertain')
     and (tg_op = 'INSERT' or new.verification_status is distinct from old.verification_status)
     and not (private.in_workflow(array['verify_leadership_evidence']) and (select auth.uid()) is not null) then
    raise exception 'Only a reviewer can verify leadership evidence' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger leadership_evidence_guard before insert or update on public.company_leadership_evidence
  for each row execute function private.guard_leadership_evidence();

alter table public.company_leadership_evidence enable row level security;
grant select on public.company_leadership_evidence to authenticated;   -- writes: pipeline + verify RPC
create policy leadership_evidence_select on public.company_leadership_evidence for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 5. research_notes (profile AND company research history, one table)
-- -----------------------------------------------------------------------------
create table public.research_notes (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces(id) on delete cascade,
  person_profile_id uuid,
  company_id        uuid,
  note              text not null check (length(btrim(note)) between 1 and 5000),
  source_url        text check (source_url ~* '^https?://' and length(source_url) <= 2048),
  created_by        uuid references public.user_profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete cascade,
  foreign key (workspace_id, company_id)
    references public.companies (workspace_id, id) on delete cascade,
  constraint research_notes_one_target check (num_nonnulls(person_profile_id, company_id) = 1)
);
create index research_notes_ws_profile_idx on public.research_notes (workspace_id, person_profile_id, created_at desc);
create index research_notes_ws_company_idx on public.research_notes (workspace_id, company_id, created_at desc);
create index research_notes_created_by_idx on public.research_notes (created_by);
create trigger research_notes_no_update before update on public.research_notes
  for each row execute function private.append_only();

alter table public.research_notes enable row level security;
grant select, delete on public.research_notes to authenticated;   -- inserts: add_research_note()
create policy research_notes_select on public.research_notes for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy research_notes_delete on public.research_notes for delete to authenticated
  using ((select private.is_admin(workspace_id)));
