-- =============================================================================
-- 0005 · Shared workflow helpers + content and audience tables
--        content_sources, social_identities, comments
--
-- Conventions (DATABASE_SCHEMA.md §1, SECURITY_PLAN.md §4–6):
--   * every table has workspace_id and unique (workspace_id, id); child FKs are
--     composite (workspace_id, x_id) so rows can never point across workspaces;
--   * RLS + policies + column grants ship in the same migration as the table;
--   * workflow columns are never client-writable; they change only through the
--     SECURITY DEFINER functions in 0012, which mark the transaction with
--     private.begin_workflow(). Guard triggers refuse workflow changes without it,
--     for clients AND for the service role (Edge Functions / AI pipeline).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Shared helpers
-- -----------------------------------------------------------------------------

-- Role check for actions (not reads). Owner/admin rights need an MFA session
-- (D21), consistent with private.is_admin(): an owner/admin without aal2 acts
-- with read-only rights. Analyst/reviewer rights need no MFA.
create or replace function private.can_act(ws uuid, roles public.workspace_role[])
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws
      and m.user_id = (select auth.uid())
      and m.role = any (roles)
      and (m.role not in ('owner', 'admin') or private.mfa_satisfied())
  );
$$;

-- Marks the current transaction as running an authorised workflow function.
-- Only SECURITY DEFINER functions call this; set_config is not reachable through
-- the Data API, so neither clients nor the service-role REST API can forge it.
create or replace function private.begin_workflow(p_name text)
returns void
language sql volatile
set search_path = ''
as $$
  select set_config('channeliam.workflow', p_name, true);
$$;

create or replace function private.end_workflow()
returns void
language sql volatile
set search_path = ''
as $$
  select set_config('channeliam.workflow', '', true);
$$;

create or replace function private.in_workflow(p_names text[])
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(current_setting('channeliam.workflow', true), '') = any (p_names);
$$;

-- Append-only tables: rows are never edited or deleted directly. Allowed only:
--   * referential actions fired by a parent delete (workspace/parent cascade, or
--     "on delete set null" when a user account is deleted) — pg_trigger_depth() > 1;
--   * erasure (erase_person) and retention purges (DELETE only).
create or replace function private.append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' then
    raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
  end if;
  if private.in_workflow(array['erase_person', 'retention_purge']) then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end;
$$;

revoke all on function private.can_act(uuid, public.workspace_role[]), private.begin_workflow(text),
  private.end_workflow(), private.in_workflow(text[]), private.append_only() from public, anon;
grant execute on function private.can_act(uuid, public.workspace_role[]), private.in_workflow(text[])
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. content_sources
-- -----------------------------------------------------------------------------
create table public.content_sources (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references public.workspaces(id) on delete cascade,
  platform            public.platform not null,
  source_type         public.content_source_type not null,
  title               text not null check (length(title) between 1 and 500),
  url                 text not null check (url ~* '^https?://' and length(url) <= 2048),
  external_content_id text not null check (length(external_content_id) between 1 and 200),
  account_name        text not null check (length(account_name) between 1 and 200),
  collection_status   public.collection_status not null default 'Active',
  integration_id      uuid,                       -- FK to integrations added in 0009
  published_at        timestamptz,
  last_collected_at   timestamptz,
  created_by          uuid default auth.uid() references public.user_profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, platform, external_content_id),
  -- source type must belong to the platform
  constraint content_sources_type_matches_platform check (
       (platform = 'YouTube'   and source_type in ('YouTube Editorial', 'YouTube Interview', 'YouTube Business Story'))
    or (platform = 'Instagram' and source_type = 'Instagram Reel')
    or (platform = 'Facebook'  and source_type = 'Facebook Post')
    or (platform = 'Meta Ads'  and source_type = 'Meta Campaign')
  )
);
create index content_sources_ws_status_idx on public.content_sources (workspace_id, collection_status);
create index content_sources_title_trgm_idx on public.content_sources using gin (title extensions.gin_trgm_ops);
create index content_sources_created_by_idx on public.content_sources (created_by);
create trigger content_sources_updated_at before update on public.content_sources
  for each row execute function private.set_updated_at();

alter table public.content_sources enable row level security;
grant select on public.content_sources to authenticated;
grant insert (workspace_id, platform, source_type, title, url, external_content_id, account_name,
              collection_status, published_at)
  on public.content_sources to authenticated;
grant update (platform, source_type, title, url, external_content_id, account_name, collection_status, published_at)
  on public.content_sources to authenticated;
grant delete on public.content_sources to authenticated;

create policy content_sources_select on public.content_sources for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy content_sources_insert on public.content_sources for insert to authenticated
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[]))
              and collection_status <> 'Demo Seed');
create policy content_sources_update on public.content_sources for update to authenticated
  using ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[])))
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[])));
create policy content_sources_delete on public.content_sources for delete to authenticated
  using ((select private.is_admin(workspace_id)));

-- -----------------------------------------------------------------------------
-- 3. social_identities (one platform account seen commenting)
-- -----------------------------------------------------------------------------
create table public.social_identities (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references public.workspaces(id) on delete cascade,
  platform             public.platform not null,
  platform_user_id     text not null check (length(platform_user_id) between 1 and 200),
  username             text not null check (length(username) between 1 and 200),
  display_name         text not null check (length(display_name) between 1 and 300),
  public_profile_url   text check (public_profile_url ~* '^https?://' and length(public_profile_url) <= 2048),
  avatar_url           text check (avatar_url ~* '^https?://' and length(avatar_url) <= 2048),
  bio_snippet          text check (length(bio_snippet) <= 2000),
  person_profile_id    uuid,                      -- composite FK added in 0006
  candidate_profile_id uuid,                      -- composite FK added in 0006
  match_status         public.identity_match_status not null default 'Unmatched',
  match_note           text check (length(match_note) <= 2000),
  matched_by           uuid references public.user_profiles(id) on delete set null,
  matched_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, platform, platform_user_id),
  constraint social_identities_match_consistency check (
       (match_status in ('Confirmed', 'Manually linked') and person_profile_id is not null and candidate_profile_id is null)
    or (match_status = 'Potential' and person_profile_id is null and candidate_profile_id is not null)
    or (match_status = 'Unmatched' and person_profile_id is null and candidate_profile_id is null)
  )
);
create index social_identities_ws_profile_idx on public.social_identities (workspace_id, person_profile_id);
create index social_identities_ws_candidate_idx on public.social_identities (workspace_id, candidate_profile_id)
  where match_status = 'Potential';
create index social_identities_ws_status_idx on public.social_identities (workspace_id, match_status);
create index social_identities_username_trgm_idx on public.social_identities using gin (username extensions.gin_trgm_ops);
create index social_identities_display_trgm_idx on public.social_identities using gin (display_name extensions.gin_trgm_ops);
create index social_identities_matched_by_idx on public.social_identities (matched_by);
create trigger social_identities_updated_at before update on public.social_identities
  for each row execute function private.set_updated_at();

-- Business rule: never merge people automatically. A link to a person profile
-- (Confirmed / Manually linked) is made only by a signed-in human through
-- link_social_identity(). Ingestion and AI may only create Unmatched/Potential.
create or replace function private.guard_identity_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.match_status in ('Confirmed', 'Manually linked')
     and (tg_op = 'INSERT'
          or old.match_status not in ('Confirmed', 'Manually linked')
          or old.person_profile_id is distinct from new.person_profile_id)
     and not (private.in_workflow(array['link_social_identity']) and (select auth.uid()) is not null) then
    raise exception 'Identities are linked to a person only by a reviewer through link_social_identity()'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger social_identities_guard_link before insert or update on public.social_identities
  for each row execute function private.guard_identity_link();

alter table public.social_identities enable row level security;
grant select on public.social_identities to authenticated;     -- writes: ingestion (service role) and RPCs only
create policy social_identities_select on public.social_identities for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 4. comments (+ current AI classification; history lives in ai_analyses)
-- -----------------------------------------------------------------------------
create table public.comments (
  id                          uuid primary key default gen_random_uuid(),
  workspace_id                uuid not null references public.workspaces(id) on delete cascade,
  content_source_id           uuid not null,
  social_identity_id          uuid not null,
  parent_comment_id           uuid,
  interaction_type            public.interaction_type not null,
  external_comment_id         text not null check (length(external_comment_id) between 1 and 200),
  external_parent_id          text check (length(external_parent_id) <= 200),
  comment_text                text not null check (length(comment_text) <= 20000),
  like_count                  integer not null default 0 check (like_count >= 0),
  published_at                timestamptz not null,
  collected_at                timestamptz not null default now(),
  processing_status           public.processing_status not null default 'Pending Classification',
  category                    public.comment_category,
  sentiment                   public.sentiment,
  business_intent             public.intent_level,
  editorial_relevance         smallint check (editorial_relevance between 0 and 100),
  partnership_interest        boolean not null default false,
  sponsorship_interest        boolean not null default false,
  event_interest              boolean not null default false,
  advisory_interest           boolean not null default false,
  industry                    public.industry,
  relevance_score             smallint check (relevance_score between 0 and 100),
  industry_keywords           text[] not null default '{}',
  suggested_opportunity       text check (length(suggested_opportunity) <= 2000),
  is_business_relevant        boolean not null default false,
  classification_analysis_id  uuid,               -- composite FK to ai_analyses added in 0007
  classified_at               timestamptz,
  relevance_overridden_by     uuid references public.user_profiles(id) on delete set null,
  relevance_overridden_at     timestamptz,
  search                      tsvector generated always as (to_tsvector('simple'::regconfig, comment_text)) stored,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, content_source_id, external_comment_id),
  foreign key (workspace_id, content_source_id)
    references public.content_sources (workspace_id, id) on delete cascade,
  foreign key (workspace_id, social_identity_id)
    references public.social_identities (workspace_id, id) on delete restrict,
  foreign key (workspace_id, parent_comment_id)
    references public.comments (workspace_id, id) on delete set null (parent_comment_id),
  constraint comments_reply_has_parent check (
    interaction_type = 'comment' or parent_comment_id is not null or external_parent_id is not null),
  constraint comments_not_own_parent check (parent_comment_id is distinct from id),
  constraint comments_classified_complete check (
    processing_status = 'Pending Classification'
    or (category is not null and sentiment is not null and business_intent is not null and relevance_score is not null))
);
create index comments_ws_published_idx on public.comments (workspace_id, published_at desc);
create index comments_ws_source_published_idx on public.comments (workspace_id, content_source_id, published_at desc);
create index comments_ws_identity_idx on public.comments (workspace_id, social_identity_id);
create index comments_ws_parent_idx on public.comments (workspace_id, parent_comment_id);
create index comments_ws_status_idx on public.comments (workspace_id, processing_status);
create index comments_ws_category_idx on public.comments (workspace_id, category);
create index comments_ws_relevant_idx on public.comments (workspace_id, is_business_relevant, relevance_score desc);
create index comments_search_idx on public.comments using gin (search);
create index comments_overridden_by_idx on public.comments (relevance_overridden_by);
create trigger comments_updated_at before update on public.comments
  for each row execute function private.set_updated_at();

-- A reply's parent must be on the same content item.
create or replace function private.check_comment_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_comment_id is not null and not exists (
    select 1 from public.comments p
    where p.workspace_id = new.workspace_id and p.id = new.parent_comment_id
      and p.content_source_id = new.content_source_id) then
    raise exception 'Parent comment belongs to a different content source' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger comments_check_parent before insert or update of parent_comment_id, content_source_id
  on public.comments for each row execute function private.check_comment_parent();

alter table public.comments enable row level security;
grant select on public.comments to authenticated;     -- writes: ingestion/classifier (service role) and set_comment_relevance()
create policy comments_select on public.comments for select to authenticated
  using ((select private.is_member(workspace_id)));
