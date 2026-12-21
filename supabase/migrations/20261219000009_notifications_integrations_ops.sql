-- =============================================================================
-- 0009 · Notifications, integrations and operations
--        notifications (per recipient), integrations (connector state),
--        private.integration_secrets, ingestion_runs, private.notify_members()
--
-- No YouTube/Meta code is added here: integrations rows only hold STATUS
-- (default "Not Configured"). Secrets never live in a public table; tokens go to
-- Supabase Vault and are referenced from private.integration_secrets.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. notifications
-- -----------------------------------------------------------------------------
create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  recipient_id uuid not null references public.user_profiles(id) on delete cascade,
  category     public.notification_category not null,
  title        text not null check (length(title) between 1 and 300),
  description  text not null check (length(description) <= 2000),
  link_path    text not null check (link_path ~ '^/[^/]' or link_path = '/'),
  entity_type  text check (entity_type in ('comment', 'person_profile', 'company', 'qualified_lead', 'research_job',
                                           'social_identity', 'content_source', 'integration')),
  entity_id    uuid,
  read_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (workspace_id, id)
);
create index notifications_recipient_idx on public.notifications (recipient_id, workspace_id, created_at desc);
create index notifications_unread_idx on public.notifications (recipient_id, workspace_id) where read_at is null;
create index notifications_ws_created_idx on public.notifications (workspace_id, created_at);   -- retention purge

alter table public.notifications enable row level security;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_select_own on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid()) and (select private.is_member(workspace_id)));
create policy notifications_update_own on public.notifications for update to authenticated
  using (recipient_id = (select auth.uid()) and (select private.is_member(workspace_id)))
  with check (recipient_id = (select auth.uid()));
create policy notifications_delete_own on public.notifications for delete to authenticated
  using (recipient_id = (select auth.uid()));

-- Fan-out helper used by workflow functions and Edge Functions. Verification
-- alerts honour workspaces.verification_alerts_enabled. Returns rows created.
create or replace function private.notify_members(
  p_workspace   uuid,
  p_category    public.notification_category,
  p_title       text,
  p_description text,
  p_link_path   text,
  p_entity_type text default null,
  p_entity_id   uuid default null,
  p_roles       public.workspace_role[] default null,   -- null = every member
  p_exclude     uuid default null                        -- usually the actor
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_category = 'verification' and not exists (
       select 1 from public.workspaces w where w.id = p_workspace and w.verification_alerts_enabled) then
    return 0;
  end if;
  insert into public.notifications (workspace_id, recipient_id, category, title, description, link_path, entity_type, entity_id)
  select p_workspace, m.user_id, p_category, left(p_title, 300), left(p_description, 2000), p_link_path, p_entity_type, p_entity_id
  from public.workspace_members m
  where m.workspace_id = p_workspace
    and (p_roles is null or m.role = any (p_roles))
    and (p_exclude is null or m.user_id <> p_exclude);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.notify_members(uuid, public.notification_category, text, text, text, text, uuid,
                                              public.workspace_role[], uuid) from public, anon, authenticated;
grant execute on function private.notify_members(uuid, public.notification_category, text, text, text, text, uuid,
                                                 public.workspace_role[], uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 2. integrations (runtime state per connector; catalog copy stays in the frontend)
-- -----------------------------------------------------------------------------
create table public.integrations (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces(id) on delete cascade,
  provider         public.integration_provider not null,
  status           public.integration_status not null default 'Not Configured',
  status_detail    text check (length(status_detail) <= 1000),
  account_label    text check (length(account_label) <= 300),
  scopes_granted   text[] not null default '{}',
  config           jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  token_expires_at timestamptz,
  last_synced_at   timestamptz,
  last_error       text check (length(last_error) <= 5000),
  connected_by     uuid references public.user_profiles(id) on delete set null,
  connected_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, provider),
  -- config holds non-secret settings only; refuse obvious secret-looking keys.
  constraint integrations_config_no_secrets check (
    not (config ?| array['access_token', 'refresh_token', 'token', 'secret', 'client_secret', 'api_key', 'password']))
);
create index integrations_connected_by_idx on public.integrations (connected_by);
create trigger integrations_updated_at before update on public.integrations
  for each row execute function private.set_updated_at();

alter table public.integrations enable row level security;
grant select, delete on public.integrations to authenticated;   -- connect/refresh: Edge Functions (service role)
create policy integrations_select on public.integrations for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy integrations_delete on public.integrations for delete to authenticated
  using ((select private.is_admin(workspace_id)));

-- Every workspace gets one "Not Configured" row per provider.
create or replace function private.create_default_integrations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.integrations (workspace_id, provider)
  select new.id, p from unnest(enum_range(null::public.integration_provider)) p
  on conflict (workspace_id, provider) do nothing;
  return null;
end;
$$;
create trigger workspaces_default_integrations after insert on public.workspaces
  for each row execute function private.create_default_integrations();
revoke all on function private.create_default_integrations() from public, anon, authenticated;

insert into public.integrations (workspace_id, provider)
select w.id, p from public.workspaces w cross join unnest(enum_range(null::public.integration_provider)) p
on conflict (workspace_id, provider) do nothing;

-- Content sources may name the connection that collects them.
alter table public.content_sources
  add constraint content_sources_integration_fk foreign key (workspace_id, integration_id)
    references public.integrations (workspace_id, id) on delete set null (integration_id);
create index content_sources_ws_integration_idx on public.content_sources (workspace_id, integration_id);

-- -----------------------------------------------------------------------------
-- 3. private.integration_secrets (never exposed; service role only)
-- -----------------------------------------------------------------------------
create table private.integration_secrets (
  integration_id  uuid primary key references public.integrations(id) on delete cascade,
  vault_secret_id uuid not null,
  rotated_at      timestamptz not null default now()
);
alter table private.integration_secrets enable row level security;
revoke all on private.integration_secrets from public, anon, authenticated;
grant select, insert, update, delete on private.integration_secrets to service_role;

-- -----------------------------------------------------------------------------
-- 4. ingestion_runs
-- -----------------------------------------------------------------------------
create table public.ingestion_runs (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces(id) on delete cascade,
  integration_id    uuid,
  content_source_id uuid,
  status            public.run_status not null default 'queued',
  started_at        timestamptz,
  finished_at       timestamptz,
  items_fetched     integer not null default 0 check (items_fetched >= 0),
  items_inserted    integer not null default 0 check (items_inserted >= 0),
  cursor            jsonb,
  error             text check (length(error) <= 5000),
  created_at        timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, integration_id)
    references public.integrations (workspace_id, id) on delete set null (integration_id),
  foreign key (workspace_id, content_source_id)
    references public.content_sources (workspace_id, id) on delete cascade,
  constraint ingestion_runs_failed_has_error check (status <> 'failed' or error is not null),
  constraint ingestion_runs_inserted_le_fetched check (items_inserted <= items_fetched)
);
create index ingestion_runs_ws_source_idx on public.ingestion_runs (workspace_id, content_source_id, created_at desc);
create index ingestion_runs_ws_integration_idx on public.ingestion_runs (workspace_id, integration_id);
create index ingestion_runs_ws_created_idx on public.ingestion_runs (workspace_id, created_at);

alter table public.ingestion_runs enable row level security;
grant select on public.ingestion_runs to authenticated;   -- written by ingestion (service role)
create policy ingestion_runs_select on public.ingestion_runs for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 5. Covering indexes for user-reference FKs created in 0003 (advisor lint
--    "unindexed foreign keys"; 0003 is applied and is not edited).
-- -----------------------------------------------------------------------------
create index if not exists workspaces_created_by_idx on public.workspaces (created_by);
create index if not exists workspace_members_invited_by_idx on public.workspace_members (invited_by);
create index if not exists workspace_invitations_invited_by_idx on public.workspace_invitations (invited_by);
create index if not exists workspace_invitations_accepted_by_idx on public.workspace_invitations (accepted_by);
create index if not exists workspace_retention_policies_updated_by_idx on public.workspace_retention_policies (updated_by);
