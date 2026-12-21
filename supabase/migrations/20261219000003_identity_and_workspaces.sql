-- =============================================================================
-- 0003 · Identity, workspaces, membership, invitations, retention policies
--
-- RLS is ENABLED on every table in the same statement block that creates it,
-- with no policies yet => deny-all until 0004 adds the policies. No table is
-- ever reachable without RLS, even between migrations.
--
-- Decisions applied: D1 (invite-only), D2 (roles), D3 (multi-workspace),
-- D6 (settings as workspace columns), D15 (configurable retention, 24-month
-- audit minimum), D20 (is_demo flag), D24 (AI daily limits per workspace).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- user_profiles: one row per auth user (replaces CURRENT_ANALYST / TEAM_MEMBERS)
-- -----------------------------------------------------------------------------
create table public.user_profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '' check (char_length(full_name) <= 200),
  avatar_path text check (char_length(avatar_path) <= 500),
  job_title   text check (char_length(job_title) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.user_profiles enable row level security;

comment on table public.user_profiles is 'Application profile for each Supabase Auth user. Email stays in auth.users.';

create trigger user_profiles_set_updated_at
  before update on public.user_profiles
  for each row execute function private.set_updated_at();

-- Create the profile automatically when Auth creates a user (invite, SSO, magic link).
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (id, full_name)
  values (
    new.id,
    left(coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      split_part(coalesce(new.email, ''), '@', 1)
    ), 200)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- workspaces (+ settings columns, D6)
-- -----------------------------------------------------------------------------
create table public.workspaces (
  id                                    uuid primary key default gen_random_uuid(),
  name                                  text not null check (char_length(name) between 1 and 120),
  slug                                  extensions.citext not null unique
                                          check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  region_focus                          text not null default '' check (char_length(region_focus) <= 200),
  -- WorkspaceSettings (src/services/demoRepository.ts)
  min_business_relevance_for_research   smallint not null default 65 check (min_business_relevance_for_research between 0 and 100),
  high_priority_opportunity_threshold   smallint not null default 85 check (high_priority_opportunity_threshold between 0 and 100),
  block_auto_merge_by_name              boolean  not null default true,
  block_duplicate_crm_transfer          boolean  not null default true,
  require_human_verification_before_crm boolean  not null default true,
  email_digest_enabled                  boolean  not null default true,
  verification_alerts_enabled           boolean  not null default true,
  -- D24 / D12: workspace-level daily AI limits (enforced by Edge Functions + RPCs later)
  ai_daily_classification_limit         integer  not null default 2000 check (ai_daily_classification_limit between 0 and 100000),
  ai_daily_research_limit               integer  not null default 50   check (ai_daily_research_limit between 0 and 5000),
  -- D20: demo workspace marker (seeded only in local/staging)
  is_demo                               boolean  not null default false,
  created_by                            uuid references public.user_profiles (id) on delete set null,
  created_at                            timestamptz not null default now(),
  updated_at                            timestamptz not null default now()
);
alter table public.workspaces enable row level security;

comment on table public.workspaces is 'Tenant boundary. Every business row carries workspace_id. Settings are columns (D6).';

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- workspace_members
-- -----------------------------------------------------------------------------
create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references public.user_profiles (id) on delete cascade,
  role         public.workspace_role not null default 'viewer',
  invited_by   uuid references public.user_profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
alter table public.workspace_members enable row level security;

create index workspace_members_user_id_idx on public.workspace_members (user_id);

create trigger workspace_members_set_updated_at
  before update on public.workspace_members
  for each row execute function private.set_updated_at();

-- A workspace must always keep at least one owner (unless the workspace itself is
-- being deleted, in which case the cascaded rows are allowed to go).
create or replace function private.protect_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role <> 'owner' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'owner' then
    return new;
  end if;
  if not exists (select 1 from public.workspaces w where w.id = old.workspace_id) then
    return coalesce(new, old);  -- workspace deletion cascade
  end if;
  if not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = old.workspace_id
      and m.role = 'owner'
      and m.user_id <> old.user_id
  ) then
    raise exception 'A workspace must keep at least one owner'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger workspace_members_protect_last_owner
  before update of role or delete on public.workspace_members
  for each row execute function private.protect_last_owner();

-- -----------------------------------------------------------------------------
-- workspace_invitations (D1: invite-only access)
-- -----------------------------------------------------------------------------
create table public.workspace_invitations (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email        extensions.citext not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 320),
  role         public.workspace_role not null default 'viewer' check (role <> 'owner'),
  invited_by   uuid not null default auth.uid() references public.user_profiles (id) on delete cascade,
  expires_at   timestamptz not null default (now() + interval '7 days'),
  accepted_at  timestamptz,
  accepted_by  uuid references public.user_profiles (id) on delete set null,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now(),
  check (accepted_at is null or revoked_at is null)
);
alter table public.workspace_invitations enable row level security;

create unique index workspace_invitations_one_open_per_email
  on public.workspace_invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null;

create index workspace_invitations_email_idx on public.workspace_invitations (email);

-- -----------------------------------------------------------------------------
-- workspace_retention_policies (D15: configurable retention, audit >= 24 months)
-- -----------------------------------------------------------------------------
create table public.workspace_retention_policies (
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  category          public.retention_category not null,
  retention_days    integer not null check (retention_days between 1 and 3650),
  legal_reviewed_at timestamptz,          -- null = legal review still required before production (D15)
  legal_review_note text check (char_length(legal_review_note) <= 2000),
  updated_by        uuid references public.user_profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (workspace_id, category),
  constraint audit_log_minimum_24_months check (category <> 'audit_log' or retention_days >= 730)
);
alter table public.workspace_retention_policies enable row level security;

comment on table public.workspace_retention_policies is
  'Per-workspace retention in days (D15). Defaults are proposals pending legal review (legal_reviewed_at is null). Purge jobs are added with pg_cron later.';

create trigger workspace_retention_policies_set_updated_at
  before update on public.workspace_retention_policies
  for each row execute function private.set_updated_at();

-- Default policies for every new workspace (values from SECURITY_PLAN.md §10).
create or replace function private.create_default_retention_policies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.workspace_retention_policies (workspace_id, category, retention_days)
  values
    (new.id, 'unqualified_comments',   730),
    (new.id, 'unqualified_identities', 730),
    (new.id, 'rejected_profiles',      180),
    (new.id, 'ai_raw_outputs',         365),
    (new.id, 'notifications',           90),
    (new.id, 'ingestion_runs',          90),
    (new.id, 'audit_log',              730)
  on conflict do nothing;
  return new;
end;
$$;

create trigger workspaces_default_retention
  after insert on public.workspaces
  for each row execute function private.create_default_retention_policies();

-- -----------------------------------------------------------------------------
-- Service role (Edge Functions, server-side only) gets table access explicitly.
-- API roles get nothing here; 0004 grants exactly what the policies allow.
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on
  public.user_profiles, public.workspaces, public.workspace_members,
  public.workspace_invitations, public.workspace_retention_policies
to service_role;
