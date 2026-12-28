-- =============================================================================
-- 0021 · Facebook Pages and Instagram professional accounts
--
-- Uses the existing tables. New: two private tables (sign-ins in progress, webhook
-- events already handled) and functions. No imported data is changed.
--
-- 1. Importing is OFF for every workspace (integrations.collection_enabled). No function
--    turns it on: that is a later, reviewed migration after the privacy and legal approval.
--    When it is on, pilot mode (0018) still applies: owner only, one or two posts, 31 days,
--    100 comments, and no new comments through webhooks.
-- 2. The Page token is kept in Supabase Vault. Only server functions can read it.
-- 3. Commenters are stored as a one-way code, never with a name, picture or link. The code
--    is pseudonymous, not anonymous: it still groups the comments of one account.
-- 4. Imported commenters cannot be linked to a person profile, so no lead can come from them.
-- 5. Comments are never offered to AI classification.
-- 6. Data not confirmed for 28 days is deleted every night. Meta's terms name no number of
--    days; this is the YouTube rule, until the legal review decides.
--
-- YouTube: six functions that act on every platform are replaced here (marked "As 00NN, plus").
-- For YouTube they do exactly what they did.
-- Needs 0019, 0020 and the Vault extension. Apply BEFORE deploying the functions and the website.
-- Reverse script: supabase/rollback/0021_down.sql.
-- =============================================================================
do $$
begin
  if to_regclass('vault.secrets') is null or to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Supabase Vault is not enabled. Tokens have no safe place without it';
  end if;
  if not (has_table_privilege('vault.secrets', 'DELETE') and has_table_privilege('vault.secrets', 'SELECT') and has_table_privilege('vault.decrypted_secrets', 'SELECT')
          and (select coalesce(bool_or(has_function_privilege(p.oid, 'EXECUTE')), false) from pg_proc p where p.pronamespace = 'vault'::regnamespace and p.proname = 'create_secret')) then
    raise exception 'This role may not use Supabase Vault, so tokens could not be stored or deleted';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Columns and private tables
-- -----------------------------------------------------------------------------
alter table public.integrations add column collection_enabled boolean not null default false;
comment on column public.integrations.collection_enabled is
  'Facebook and Instagram only: false = nothing is imported and webhooks add nothing. Changed only by a migration, after the privacy and legal approval.';
comment on column public.integrations.pilot_mode is
  'YouTube, Facebook and Instagram: imports are limited to a few items, dates and a comment limit, and to the owner. Changed only by a migration.';

alter table public.content_sources
  add column from_meta boolean not null default false,
  drop constraint content_sources_type_matches_platform,
  add constraint content_sources_type_matches_platform check (
       (platform = 'YouTube'   and source_type in ('YouTube Editorial', 'YouTube Interview', 'YouTube Business Story', 'YouTube Video'))
    or (platform = 'Instagram' and source_type in ('Instagram Reel', 'Instagram Post'))
    or (platform = 'Facebook'  and source_type = 'Facebook Post')
    or (platform = 'Meta Ads'  and source_type = 'Meta Campaign'));
comment on column public.content_sources.from_meta is
  'A Facebook or Instagram import created this row, so it expires with the rest. False = a member typed it in.';

alter table public.ingestion_runs
  drop constraint ingestion_runs_kind_check,
  add constraint ingestion_runs_kind_check check (kind in ('youtube_sync', 'comment_classification', 'facebook_sync', 'instagram_sync'));

-- Webhook deletions look a comment up by its platform ID.
create index comments_external_idx on public.comments (external_comment_id);

alter table private.integration_secrets add column owner_hash text check (length(owner_hash) = 64);
comment on column private.integration_secrets.owner_hash is
  'One-way code of the Meta user who connected the account, to carry out their deletion request.';

-- A sign-in in progress: at most one per workspace and provider.
create table private.meta_logins (
  workspace_id    uuid not null references public.workspaces(id) on delete cascade,
  provider        public.integration_provider not null check (provider in ('facebook', 'instagram')),
  user_id         uuid not null references public.user_profiles(id) on delete cascade,
  state_hash      text unique check (length(state_hash) = 64),   -- null once used
  vault_secret_id uuid,                                          -- the person's own token, until a Page is chosen
  owner_hash      text check (length(owner_hash) = 64),
  scopes          text[] not null default '{}',
  access_until    timestamptz,
  expires_at      timestamptz not null,
  attempts        integer not null default 1,
  window_start    timestamptz not null default now(),
  primary key (workspace_id, provider)
);
create index meta_logins_user_idx on private.meta_logins (user_id);

-- Meta sends an event again for up to 36 hours if it is unsure we got it. Holds only hashes.
create table private.meta_events (
  event_hash  text primary key check (length(event_hash) = 64),
  received_at timestamptz not null default now()
);
create index meta_events_received_idx on private.meta_events (received_at);

alter table private.meta_logins enable row level security;    -- no policies: only definer code touches them
alter table private.meta_events enable row level security;
revoke all on private.meta_logins, private.meta_events from public, anon, authenticated, service_role;
-- 0009 let server functions read this table directly. They now go through the functions below.
revoke all on private.integration_secrets from service_role;

-- A token never outlives the row that points to it, however that row disappears.
create or replace function private.drop_vault_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.vault_secret_id;
  return null;
end;
$$;
create trigger integration_secrets_drop_token after delete on private.integration_secrets
  for each row execute function private.drop_vault_secret();
create trigger integration_secrets_replace_token after update on private.integration_secrets
  for each row when (old.vault_secret_id is distinct from new.vault_secret_id) execute function private.drop_vault_secret();
create trigger meta_logins_drop_token after delete on private.meta_logins
  for each row when (old.vault_secret_id is not null) execute function private.drop_vault_secret();
create trigger meta_logins_replace_token after update on private.meta_logins
  for each row when (old.vault_secret_id is not null and old.vault_secret_id is distinct from new.vault_secret_id)
  execute function private.drop_vault_secret();

-- -----------------------------------------------------------------------------
-- 2. Small helpers
-- -----------------------------------------------------------------------------
create or replace function private.meta_provider(p_provider text)
returns public.integration_provider
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_provider is null or p_provider not in ('facebook', 'instagram') then
    raise exception 'Unknown provider' using errcode = 'invalid_parameter_value';
  end if;
  return p_provider::public.integration_provider;
end;
$$;

create or replace function private.meta_platform(p_provider public.integration_provider)
returns public.platform
language sql immutable
set search_path = ''
as $$ select case p_provider when 'facebook' then 'Facebook' when 'instagram' then 'Instagram' end::public.platform $$;

-- The account whose posts are read: the Page, or the Instagram account linked to it.
create or replace function private.meta_account(p_provider public.integration_provider, p_config jsonb)
returns text
language sql immutable
set search_path = ''
as $$ select case p_provider when 'facebook' then p_config ->> 'page_id' when 'instagram' then p_config ->> 'instagram_id' end $$;

create or replace function private.meta_status(p_code text)
returns public.integration_status
language sql immutable
set search_path = ''
as $$
  select case when p_code = 'token_expired' then 'Token Expired' when p_code = 'permission_missing' then 'Permission Required'
              when p_code in ('blocked', 'app_config', 'account_unavailable', 'account_mismatch') then 'Error' end::public.integration_status
$$;

create or replace function private.meta_user_hash(p_user_id text)
returns text
language sql immutable
set search_path = ''
as $$ select encode(sha256(convert_to('meta-user/' || p_user_id, 'UTF8')), 'hex') $$;

-- -----------------------------------------------------------------------------
-- 3. Who may do what
-- -----------------------------------------------------------------------------
create or replace function public.authorize_meta_action(p_workspace uuid, p_provider text, p_action text)
returns uuid
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_int public.integrations%rowtype;
begin
  perform private.assert_member(p_workspace, 'Workspace');
  select * into v_int from public.integrations where workspace_id = p_workspace and provider = private.meta_provider(p_provider);
  if p_action = 'connect' then
    perform private.assert_can(p_workspace, array['owner']::public.workspace_role[], 'connect a Facebook or Instagram account');
  elsif p_action in ('test', 'disconnect') then
    perform private.assert_can(p_workspace, array['owner', 'admin']::public.workspace_role[], 'manage integrations');
  elsif p_action = 'sync' then
    -- A missing setting counts as pilot mode, and as switched off.
    if coalesce(v_int.pilot_mode, true) then
      perform private.assert_can(p_workspace, array['owner']::public.workspace_role[], 'run imports during the pilot');
    else
      perform private.assert_can(p_workspace, array['owner', 'admin', 'analyst']::public.workspace_role[], 'run imports');
    end if;
    if not coalesce(v_int.collection_enabled, false) then
      raise exception 'Importing from % is switched off until the privacy and legal approval', private.meta_platform(private.meta_provider(p_provider))
        using errcode = 'object_not_in_prerequisite_state';
    end if;
  else
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  return (select auth.uid());
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Connecting (server functions, after authorize_meta_action)
-- -----------------------------------------------------------------------------
create or replace function private.assert_no_meta_job(p_workspace uuid, p_provider public.integration_provider)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.ingestion_runs where workspace_id = p_workspace and kind = p_provider || '_sync' and status in ('queued', 'running')) then
    raise exception 'Wait for the current import to finish, or cancel it, before changing the connection' using errcode = 'object_not_in_prerequisite_state';
  end if;
end;
$$;

create or replace function public.begin_meta_login(p_workspace uuid, p_actor uuid, p_provider text, p_state_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider public.integration_provider := private.meta_provider(p_provider);
begin
  perform private.assert_no_meta_job(p_workspace, v_provider);
  if exists (select 1 from private.meta_logins l where l.workspace_id = p_workspace and l.provider = v_provider
             and l.attempts >= 10 and l.window_start > now() - interval '1 hour') then
    raise exception 'Too many sign-in attempts. Try again in an hour' using errcode = 'object_not_in_prerequisite_state';
  end if;
  insert into private.meta_logins as l (workspace_id, provider, user_id, state_hash, expires_at)
  values (p_workspace, v_provider, p_actor, p_state_hash, now() + interval '10 minutes')
  on conflict (workspace_id, provider) do update
  set user_id = excluded.user_id, state_hash = excluded.state_hash, expires_at = excluded.expires_at,
      vault_secret_id = null, owner_hash = null, scopes = '{}', access_until = null,
      attempts = case when l.window_start > now() - interval '1 hour' then l.attempts + 1 else 1 end,
      window_start = case when l.window_start > now() - interval '1 hour' then l.window_start else now() end;
end;
$$;

-- Works once, for the same member, workspace and provider, within ten minutes.
create or replace function public.use_meta_state(p_workspace uuid, p_actor uuid, p_provider text, p_state_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.meta_logins set state_hash = null
  where workspace_id = p_workspace and provider = private.meta_provider(p_provider) and user_id = p_actor
    and state_hash = p_state_hash and expires_at > now();
  if not found then
    raise exception 'This sign-in has expired or was not started here. Press Connect again' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create or replace function public.save_meta_login(
  p_workspace uuid, p_actor uuid, p_provider text, p_token text, p_meta_user text, p_scopes text[], p_access_until timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.meta_logins
  set vault_secret_id = vault.create_secret(p_token, 'meta-login-' || gen_random_uuid()), owner_hash = private.meta_user_hash(p_meta_user),
      scopes = p_scopes, access_until = p_access_until, expires_at = now() + interval '30 minutes'
  where workspace_id = p_workspace and provider = private.meta_provider(p_provider) and user_id = p_actor and state_hash is null;
  if not found then
    raise exception 'This sign-in has expired. Press Connect again' using errcode = 'object_not_in_prerequisite_state';
  end if;
end;
$$;

create or replace function public.get_meta_login(p_workspace uuid, p_actor uuid, p_provider text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  select s.decrypted_secret into v_token
  from private.meta_logins l join vault.decrypted_secrets s on s.id = l.vault_secret_id
  where l.workspace_id = p_workspace and l.provider = private.meta_provider(p_provider) and l.user_id = p_actor
    and l.state_hash is null and l.expires_at > now();
  if v_token is null then
    raise exception 'This sign-in has expired. Press Connect again' using errcode = 'object_not_in_prerequisite_state';
  end if;
  return v_token;
end;
$$;

-- Stores the token of the chosen Page and deletes the person's own token.
create or replace function public.save_meta_connection(p_workspace uuid, p_actor uuid, p_provider text, p_account jsonb, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider public.integration_provider := private.meta_provider(p_provider);
  v_login    private.meta_logins%rowtype;
  v_id       uuid;
begin
  if coalesce(p_account ->> 'page_id', '') !~ '^\d{1,30}$' or coalesce(p_token, '') = ''
     or (v_provider = 'instagram' and coalesce(p_account ->> 'instagram_id', '') !~ '^\d{1,30}$') then
    raise exception 'Invalid account' using errcode = 'invalid_parameter_value';
  end if;
  perform private.assert_no_meta_job(p_workspace, v_provider);
  delete from private.meta_logins
  where workspace_id = p_workspace and provider = v_provider and user_id = p_actor and state_hash is null
    and vault_secret_id is not null and expires_at > now()
  returning * into v_login;
  if v_login.workspace_id is null then
    raise exception 'This sign-in has expired. Press Connect again' using errcode = 'object_not_in_prerequisite_state';
  end if;
  update public.integrations
  set status = 'Connected', status_detail = null, last_error = null,
      account_label = left(case when v_provider = 'instagram' then '@' || (p_account ->> 'username') else p_account ->> 'page_name' end, 300),
      config = jsonb_strip_nulls(jsonb_build_object(
        'page_id', p_account ->> 'page_id', 'page_name', left(p_account ->> 'page_name', 300),
        'instagram_id', case when v_provider = 'instagram' then p_account ->> 'instagram_id' end,
        'webhooks', coalesce((p_account ->> 'webhooks')::boolean, false), 'daily_quota_budget', config -> 'daily_quota_budget')),
      scopes_granted = v_login.scopes, token_expires_at = v_login.access_until,
      connected_by = p_actor, connected_at = now(), last_tested_at = now()
  where workspace_id = p_workspace and provider = v_provider returning id into v_id;
  insert into private.integration_secrets (integration_id, vault_secret_id, owner_hash)
  values (v_id, vault.create_secret(p_token, 'meta-page-' || gen_random_uuid()), v_login.owner_hash)
  on conflict (integration_id) do update
  set vault_secret_id = excluded.vault_secret_id, owner_hash = excluded.owner_hash, rotated_at = now();
end;
$$;

-- For server functions only. `shared`: the other platform uses the same Page.
create or replace function public.get_meta_connection(p_workspace uuid, p_provider text)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('token', s.decrypted_secret, 'page_id', i.config ->> 'page_id', 'instagram_id', i.config ->> 'instagram_id',
    'shared', exists (select 1 from public.integrations o where o.provider in ('facebook', 'instagram') and o.id <> i.id and o.config ->> 'page_id' = i.config ->> 'page_id'))
  from public.integrations i
  join private.integration_secrets x on x.integration_id = i.id
  join vault.decrypted_secrets s on s.id = x.vault_secret_id
  where i.workspace_id = p_workspace and i.provider = private.meta_provider(p_provider)
$$;

create or replace function public.record_meta_check(p_workspace uuid, p_provider text, p_code text, p_message text, p_label text, p_units integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.begin_workflow('ingestion');
  update public.integrations
  set status = case when p_code is null then 'Connected' else coalesce(private.meta_status(p_code), status) end,
      last_error = case when p_code is not null then left(p_message, 5000) end,
      account_label = coalesce(left(p_label, 300), account_label), last_tested_at = now(),
      quota_units_used = case when quota_day = private.quota_today() then quota_units_used else 0 end + greatest(coalesce(p_units, 0), 0),
      quota_day = private.quota_today()
  where workspace_id = p_workspace and provider = private.meta_provider(p_provider) and config ? 'page_id';
  perform private.end_workflow();
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Disconnecting and deletion requests
-- -----------------------------------------------------------------------------
create or replace function private.delete_orphan_commenters(p_workspace uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.social_identities i
  where i.workspace_id = p_workspace and i.platform in ('Facebook', 'Instagram')
    and (i.platform_user_id like 'hashed:%' or i.is_placeholder) and i.person_profile_id is null and i.candidate_profile_id is null
    and not exists (select 1 from public.comments c where c.workspace_id = i.workspace_id and c.social_identity_id = i.id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function private.drop_meta_connection(p_integration uuid, p_delete_data boolean, p_reason text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_int public.integrations%rowtype;
  v_run uuid;
begin
  -- Same order as an import (job, then authors), so the two cannot block each other.
  select * into v_int from public.integrations where id = p_integration;
  for v_run in select id from public.ingestion_runs
               where workspace_id = v_int.workspace_id and kind = v_int.provider || '_sync' and status in ('queued', 'running') for update loop
    perform private.fail_run(v_run, 'cancelled', p_reason);
  end loop;
  delete from private.integration_secrets where integration_id = v_int.id;     -- the token goes with it
  delete from private.meta_logins where workspace_id = v_int.workspace_id and provider = v_int.provider;
  if p_delete_data then
    perform private.begin_workflow('ingestion');   -- deleted texts must not be copied to the change log
    perform private.lock_authors(v_int.workspace_id);
    delete from public.comments c using public.content_sources s
    where s.workspace_id = v_int.workspace_id and s.integration_id = v_int.id and c.workspace_id = s.workspace_id and c.content_source_id = s.id;
    perform private.delete_orphan_commenters(v_int.workspace_id);
    delete from public.content_sources s where s.workspace_id = v_int.workspace_id and s.integration_id = v_int.id and s.from_meta;
    update public.ingestion_runs j set params = j.params - 'item_ids', cursor = null
    where j.workspace_id = v_int.workspace_id and j.integration_id = v_int.id;
    perform private.end_workflow();
  end if;
  update public.integrations
  set status = 'Not Configured', status_detail = null, account_label = null, config = '{}'::jsonb, scopes_granted = '{}',
      token_expires_at = null, last_error = null, connected_by = null, connected_at = null, last_tested_at = null
  where id = v_int.id;
end;
$$;

create or replace function public.disconnect_meta(p_workspace uuid, p_provider text, p_delete_data boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.authorize_meta_action(p_workspace, p_provider, 'disconnect');
  perform private.drop_meta_connection(i.id, coalesce(p_delete_data, false), 'The account was disconnected')
  from public.integrations i where i.workspace_id = p_workspace and i.provider = private.meta_provider(p_provider);
end;
$$;

-- Meta's "remove app" and "delete my data" requests, already verified by the webhook function.
create or replace function public.forget_meta_user(p_meta_user text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_n  integer := 0;
begin
  delete from private.meta_logins where owner_hash = private.meta_user_hash(p_meta_user);
  for v_id in select integration_id from private.integration_secrets where owner_hash = private.meta_user_hash(p_meta_user) loop
    perform private.drop_meta_connection(v_id, true, 'The person who connected the account removed the app');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Jobs
-- -----------------------------------------------------------------------------
create or replace function public.start_meta_run(p_workspace uuid, p_provider text, p_params jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p     jsonb := coalesce(p_params, '{}'::jsonb);
  v_int   public.integrations%rowtype;
  v_from  date;
  v_to    date;
  v_posts integer;
  v_max   integer;
  v_with  boolean;
  v_full  boolean;
  v_id    uuid;
begin
  perform public.authorize_meta_action(p_workspace, p_provider, 'sync');
  if jsonb_typeof(v_p) <> 'object' or exists (select 1 from jsonb_object_keys(v_p) k
       where k not in ('from', 'to', 'include_comments', 'max_posts', 'max_comments', 'full_refresh')) then
    raise exception 'Unknown import setting' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_int from public.integrations where workspace_id = p_workspace and provider = private.meta_provider(p_provider);
  if private.meta_account(v_int.provider, v_int.config) is null
     or not exists (select 1 from private.integration_secrets x where x.integration_id = v_int.id) then
    raise exception 'Connect an account first' using errcode = 'object_not_in_prerequisite_state';
  end if;
  if v_int.status in ('Token Expired', 'Permission Required') then
    raise exception 'The connection no longer works. Reconnect the account first' using errcode = 'object_not_in_prerequisite_state';
  end if;
  v_from  := nullif(v_p ->> 'from', '')::date;
  v_to    := nullif(v_p ->> 'to', '')::date;
  v_with  := coalesce((v_p ->> 'include_comments')::boolean, false);
  v_full  := coalesce((v_p ->> 'full_refresh')::boolean, false);
  v_posts := (v_p ->> 'max_posts')::integer;
  v_max   := case when v_with then (v_p ->> 'max_comments')::integer end;
  if v_from > v_to then
    raise exception 'The start date must be before the end date' using errcode = 'invalid_parameter_value';
  end if;
  if v_posts < 1 or v_max < 1 then
    raise exception 'A limit must be at least 1' using errcode = 'invalid_parameter_value';
  end if;
  if v_int.pilot_mode then
    if v_from is null or v_to is null or v_to - v_from > 30 then
      raise exception 'Enter both dates, at most 31 days apart' using errcode = 'invalid_parameter_value';
    end if;
    if v_posts is null or v_posts > 2 then
      raise exception 'Import one or two posts during the pilot' using errcode = 'invalid_parameter_value';
    end if;
    if v_with and (v_max is null or v_max > 100) then
      raise exception 'Set a comment limit from 1 to 100' using errcode = 'invalid_parameter_value';
    end if;
    if v_full then
      raise exception 'Re-reading all comments is switched off during the pilot' using errcode = 'invalid_parameter_value';
    end if;
  end if;
  begin
    insert into public.ingestion_runs (workspace_id, integration_id, kind, requested_by, params)
    values (p_workspace, v_int.id, v_int.provider || '_sync', (select auth.uid()), jsonb_strip_nulls(jsonb_build_object(
      'from', v_from, 'to', v_to, 'include_comments', v_with, 'max_posts', v_posts, 'max_comments', v_max, 'full_refresh', v_full)))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'An import of this account is already in progress' using errcode = 'object_not_in_prerequisite_state';
  end;
  return v_id;
end;
$$;

create or replace function public.resume_meta_run(p_run uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run   public.ingestion_runs%rowtype;
  v_pilot boolean;
begin
  select * into v_run from public.ingestion_runs where id = p_run for update;
  perform private.assert_member(v_run.workspace_id, 'Job');
  if v_run.kind not in ('facebook_sync', 'instagram_sync') then
    raise exception 'Unknown job' using errcode = 'invalid_parameter_value';
  end if;
  perform public.authorize_meta_action(v_run.workspace_id, replace(v_run.kind, '_sync', ''), 'sync');
  select i.pilot_mode into v_pilot from public.integrations i where i.id = v_run.integration_id;
  if coalesce(v_pilot, true) and not v_run.params ? 'max_posts' then
    raise exception 'This job was not limited to a few posts. Start a new one' using errcode = 'object_not_in_prerequisite_state';
  end if;
  if v_run.status = 'succeeded' or v_run.outcome_code = 'cancelled' or v_run.params ? 'expired' then
    raise exception 'This job cannot be resumed. Start a new one' using errcode = 'object_not_in_prerequisite_state';
  end if;
  if v_run.status = 'running' and v_run.lease_expires_at > now() then
    raise exception 'This job is still running' using errcode = 'object_not_in_prerequisite_state';
  end if;
  begin
    update public.ingestion_runs
    set status = 'queued', error = null, outcome_code = null, finished_at = null, slices = 0, lease_token = null, lease_expires_at = null
    where id = p_run;
  exception when unique_violation then
    raise exception 'An import of this account is already in progress' using errcode = 'object_not_in_prerequisite_state';
  end;
  return p_run;
end;
$$;

-- As claim_ingestion_run(), plus: the switch is checked again for every step.
create or replace function public.claim_meta_run(p_run uuid, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs%rowtype;
begin
  select * into v_run from public.ingestion_runs where id = p_run and kind = private.meta_provider(p_provider) || '_sync';
  if v_run.id is null then
    return null;
  end if;
  if not exists (select 1 from public.integrations i where i.id = v_run.integration_id and i.collection_enabled) then
    perform private.fail_run(p_run, 'switched_off', 'Importing was switched off')
    from public.ingestion_runs r where r.id = p_run and r.status in ('queued', 'running');
    return null;
  end if;
  return public.claim_ingestion_run(p_run);
end;
$$;

create or replace function public.finish_meta_run(p_run uuid, p_lease uuid, p_code text, p_error text default null, p_units integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.finish_ingestion_run(p_run, p_lease, p_code, p_error, p_units);
  if p_error is not null and private.meta_status(p_code) is not null then
    perform private.begin_workflow('ingestion');
    update public.integrations i set status = private.meta_status(p_code)
    from public.ingestion_runs r where r.id = p_run and i.id = r.integration_id;
    perform private.end_workflow();
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. What an import may store
-- -----------------------------------------------------------------------------
create or replace function private.meta_job(p_run public.ingestion_runs)
returns public.integrations
language plpgsql
set search_path = ''
as $$
declare
  v_int public.integrations%rowtype;
begin
  select * into v_int from public.integrations where id = p_run.integration_id;
  if p_run.kind not in ('facebook_sync', 'instagram_sync') or v_int.id is null or not v_int.collection_enabled then
    raise exception 'Importing is switched off' using errcode = 'object_not_in_prerequisite_state';
  end if;
  return v_int;
end;
$$;

create or replace function public.upsert_meta_posts(p_run uuid, p_lease uuid, p_posts jsonb, p_cursor jsonb, p_units integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run      public.ingestion_runs;
  v_int      public.integrations;
  v_platform public.platform;
  v_ids      jsonb;
  v_left     integer;
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, p_cursor, p_units);
  v_int := private.meta_job(v_run);
  v_platform := private.meta_platform(v_int.provider);
  if v_run.params ? 'max_posts' then
    v_left := greatest((v_run.params ->> 'max_posts')::integer - jsonb_array_length(coalesce(v_run.params -> 'item_ids', '[]')), 0);
  end if;
  with wanted as (
    select distinct on (p.id) p.* from jsonb_to_recordset(p_posts) as p(id text, account_id text, reel boolean, text text, url text,
      published_at timestamptz, like_count bigint, comment_count bigint)
    where p.id ~ '^\d{1,40}(_\d{1,40})?$' and p.published_at is not null
      and p.account_id = private.meta_account(v_int.provider, v_int.config)
      and not coalesce(v_run.params -> 'item_ids' ? p.id, false)
      and (v_run.params ->> 'from' is null or (p.published_at at time zone 'UTC')::date >= (v_run.params ->> 'from')::date)
      and (v_run.params ->> 'to' is null or (p.published_at at time zone 'UTC')::date <= (v_run.params ->> 'to')::date)
  ), chosen as (
    select * from wanted order by published_at desc, id limit v_left     -- null = no limit
  ), written as (
    insert into public.content_sources as s (
      workspace_id, platform, source_type, title, url, external_content_id, account_name, integration_id, published_at,
      description, channel_external_id, like_count, comment_count, metadata_synced_at, created_by, from_meta)
    select v_run.workspace_id, v_platform,
      case when v_platform = 'Facebook' then 'Facebook Post' when c.reel then 'Instagram Reel' else 'Instagram Post' end::public.content_source_type,
      coalesce(nullif(left(btrim(split_part(btrim(c.text), E'\n', 1)), 120), ''), v_platform || ' post'),
      case when c.url ~ '^https://([a-z0-9-]+\.)*(facebook|instagram)\.com/' and length(c.url) <= 2048 then c.url
           when v_platform = 'Facebook' then 'https://www.facebook.com/' || c.id else 'https://www.instagram.com/' end,
      c.id, left(coalesce(nullif(v_int.account_label, ''), v_platform::text), 200), v_int.id, c.published_at, left(c.text, 10000), c.account_id,
      case when c.like_count >= 0 then c.like_count end, case when c.comment_count >= 0 then c.comment_count end,   -- hidden = unknown, not 0
      now(), v_run.requested_by, true
    from chosen c
    on conflict (workspace_id, platform, external_content_id) do update
    set title = excluded.title, url = excluded.url, account_name = excluded.account_name, integration_id = excluded.integration_id,
        published_at = excluded.published_at, description = excluded.description, channel_external_id = excluded.channel_external_id,
        like_count = excluded.like_count, comment_count = excluded.comment_count, metadata_synced_at = now(),
        ingestion_status = case when s.ingestion_status = 'unavailable' then 'not_synced' else s.ingestion_status end
    returning external_content_id
  )
  select coalesce(jsonb_agg(external_content_id), '[]'::jsonb) into v_ids from written;
  update public.ingestion_runs
  set videos_found = videos_found + jsonb_array_length(v_ids),
      params = case when params ? 'max_posts' then params || jsonb_build_object('item_ids', coalesce(params -> 'item_ids', '[]') || v_ids) else params end
  where id = p_run;
  perform private.end_workflow();
  return jsonb_build_object('stored', jsonb_array_length(v_ids), 'limit_reached', coalesce(jsonb_array_length(v_ids) >= v_left, false));
end;
$$;

-- The only place that writes Facebook and Instagram comments, for imports and webhooks alike.
-- p_partial: a webhook knows the text but not the figures, so stored figures stay.
create or replace function private.store_meta_comments(p_workspace uuid, p_platform public.platform, p_source uuid, p_comments jsonb, p_partial boolean)
returns integer[]
language plpgsql
set search_path = ''
as $$
declare
  v_comments jsonb;
  v_pass     text;
  v_n        integer;
  v_new      integer;
  v_result   integer[] := '{0,0}';
begin
  -- The account ID becomes a one-way code here, before anything is stored. Erased people stay erased.
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'parent_id', c.parent_id, 'text', c.text, 'published_at', c.published_at,
           'like_count', c.like_count, 'reply_count', c.reply_count, 'code', h.code, 'known', c.author_id is not null)), '[]'::jsonb)
  into v_comments
  from jsonb_to_recordset(p_comments) as c(id text, parent_id text, author_id text, text text, published_at timestamptz, like_count integer, reply_count integer)
  cross join lateral (select private.identity_hash(p_workspace, p_platform, coalesce(c.author_id, 'unknown:' || c.id)) as code) h
  where length(c.id) between 1 and 200 and c.published_at is not null
    and not exists (select 1 from private.erased_identities x where x.workspace_id = p_workspace and x.platform = p_platform and x.id_hash = h.code);

  -- A reply is stored only with its comment, so replies to an erased person's comment do not come back.
  -- Repeated because a reply can answer another reply.
  loop
    select coalesce(jsonb_agg(e.c), '[]'::jsonb) into v_comments
    from jsonb_array_elements(v_comments) as e(c)
    where e.c ->> 'parent_id' is null
       or exists (select 1 from jsonb_array_elements(v_comments) as o(c) where o.c ->> 'id' = e.c ->> 'parent_id')
       or exists (select 1 from public.comments o where o.workspace_id = p_workspace and o.content_source_id = p_source
                  and o.external_comment_id = e.c ->> 'parent_id');
    exit when v_n is not distinct from jsonb_array_length(v_comments);
    v_n := jsonb_array_length(v_comments);
  end loop;

  insert into public.social_identities (workspace_id, platform, platform_user_id, username, display_name, is_placeholder)
  select distinct on (c.code) p_workspace, p_platform, 'hashed:' || c.code, p_platform || ' commenter ' || left(c.code, 6),
         p_platform || ' commenter ' || left(c.code, 6), not c.known
  from jsonb_to_recordset(v_comments) as c(code text, known boolean)
  order by c.code
  on conflict (workspace_id, platform, platform_user_id) do nothing;

  foreach v_pass in array array['comment', 'reply'] loop
    with incoming as (
      select distinct on (c.id) c.*
      from jsonb_to_recordset(v_comments) as c(id text, parent_id text, code text, text text, published_at timestamptz, like_count integer, reply_count integer)
      where (c.parent_id is null) = (v_pass = 'comment')
    ), written as (
      insert into public.comments as t (
        workspace_id, content_source_id, social_identity_id, parent_comment_id, interaction_type, external_comment_id,
        external_parent_id, comment_text, like_count, reply_count, published_at, last_seen_at)
      select p_workspace, p_source, i.id, p.id, v_pass::public.interaction_type, c.id, c.parent_id, left(coalesce(c.text, ''), 20000),
             greatest(coalesce(c.like_count, 0), 0), case when c.reply_count >= 0 then c.reply_count end, c.published_at, now()
      from incoming c
      join public.social_identities i on i.workspace_id = p_workspace and i.platform = p_platform and i.platform_user_id = 'hashed:' || c.code
      left join public.comments p on p.workspace_id = p_workspace and p.content_source_id = p_source and p.external_comment_id = c.parent_id
      on conflict (workspace_id, content_source_id, external_comment_id) do update
      set comment_text = excluded.comment_text, like_count = case when p_partial then t.like_count else excluded.like_count end,
          reply_count = coalesce(excluded.reply_count, t.reply_count),
          parent_comment_id = coalesce(excluded.parent_comment_id, t.parent_comment_id),
          last_seen_at = now(), removed_from_source_at = null
      returning (xmax = 0) as is_new
    )
    select count(*), count(*) filter (where is_new) into v_n, v_new from written;
    v_result := array[v_result[1] + v_n, v_result[2] + v_new];
  end loop;
  return v_result;
end;
$$;

create or replace function public.upsert_meta_comments(
  p_run uuid, p_lease uuid, p_source uuid, p_comments jsonb, p_cursor jsonb, p_units integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run      public.ingestion_runs;
  v_int      public.integrations;
  v_comments jsonb := p_comments;
  v_left     integer;
  v_offered  integer;
  v_done     integer[];
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, p_cursor, p_units);
  v_int := private.meta_job(v_run);
  if not exists (select 1 from public.content_sources s
                 where s.id = p_source and s.workspace_id = v_run.workspace_id and s.last_ingestion_run_id = p_run) then
    raise exception 'This post is not part of the job' using errcode = 'invalid_parameter_value';
  end if;
  perform private.lock_authors(v_run.workspace_id, true);

  -- The limit of the job counts different comments. touch_run() holds the job's row lock, so the count is exact.
  if v_run.params ? 'max_comments' then
    select greatest((v_run.params ->> 'max_comments')::integer - count(*), 0) into v_left
    from public.comments c
    join public.content_sources s on s.workspace_id = c.workspace_id and s.id = c.content_source_id
    where s.workspace_id = v_run.workspace_id and s.last_ingestion_run_id = p_run and c.last_seen_at >= v_run.started_at;
    select coalesce(jsonb_agg(x.c order by x.n) filter (where x.again or x.place <= v_left), '[]'::jsonb), count(*) filter (where not x.again)
    into v_comments, v_offered
    from (
      select e.c, e.n, a.again, row_number() over (partition by a.again order by e.n) as place
      from jsonb_array_elements(p_comments) with ordinality as e(c, n)
      cross join lateral (select exists (
        select 1 from public.comments o
        where o.workspace_id = v_run.workspace_id and o.content_source_id = p_source
          and o.external_comment_id = e.c ->> 'id' and o.last_seen_at >= v_run.started_at) as again) a) x;
  end if;

  v_done := private.store_meta_comments(v_run.workspace_id, private.meta_platform(v_int.provider), p_source, v_comments, false);
  update public.ingestion_runs
  set items_fetched = items_fetched + v_done[1], items_inserted = items_inserted + v_done[2] where id = p_run;
  perform private.end_workflow();
  return jsonb_build_object('fetched', v_done[1], 'inserted', v_done[2])
    || case when v_left is not null then jsonb_build_object('limit_reached', v_offered >= v_left, 'cut', v_offered > v_left) else '{}'::jsonb end;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Webhooks (the function has verified Meta's signature)
-- -----------------------------------------------------------------------------
-- Each event: hash, provider, action (add | remove), account_id, post_id, comment_id, and for add:
-- parent_id, author_id, text, published_at. Comments are added only to posts that an import already stored.
create or replace function public.process_meta_events(p_events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e         record;
  s         record;
  v_removed text;
  v_n       integer;
  v_added   integer := 0;
  v_deleted integer := 0;
begin
  perform private.begin_workflow('ingestion');
  for e in
    select x.*, private.meta_platform(private.meta_provider(x.provider)) as platform
    from jsonb_to_recordset(p_events) as x(hash text, provider text, action text, account_id text, post_id text, comment_id text,
      parent_id text, author_id text, text text, published_at timestamptz)
  loop
    insert into private.meta_events (event_hash) values (e.hash) on conflict do nothing;
    continue when not found;                                             -- sent twice
    v_removed := encode(sha256(convert_to('removed/' || e.platform || '/' || e.comment_id, 'UTF8')), 'hex');

    if e.action = 'remove' then
      -- Always carried out, also while importing is switched off or after a disconnect.
      insert into private.meta_events (event_hash) values (v_removed) on conflict do nothing;
      for s in select distinct c.workspace_id, c.content_source_id from public.comments c
               join public.content_sources t on t.workspace_id = c.workspace_id and t.id = c.content_source_id
               where c.external_comment_id = e.comment_id and t.platform = e.platform loop
        perform private.lock_authors(s.workspace_id);
        with recursive gone as (
          select c.id, c.external_comment_id from public.comments c
          where c.workspace_id = s.workspace_id and c.content_source_id = s.content_source_id and c.external_comment_id = e.comment_id
          union
          select c.id, c.external_comment_id from public.comments c join gone g on c.external_parent_id = g.external_comment_id
          where c.workspace_id = s.workspace_id and c.content_source_id = s.content_source_id)
        delete from public.comments c using gone g where c.id = g.id;
        get diagnostics v_n = row_count;
        v_deleted := v_deleted + v_n;
        perform private.delete_orphan_commenters(s.workspace_id);
      end loop;
    -- An "added" that arrives after its own "removed" must not bring the comment back.
    elsif e.action = 'add' and not exists (select 1 from private.meta_events m where m.event_hash = v_removed) then
      for s in select t.id, t.workspace_id from public.integrations i
               join public.content_sources t on t.workspace_id = i.workspace_id and t.integration_id = i.id and t.platform = e.platform
               where i.provider = e.provider::public.integration_provider and private.meta_account(i.provider, i.config) = e.account_id
                 and i.collection_enabled and not i.pilot_mode and i.status = 'Connected' and (i.config ->> 'webhooks')::boolean
                 and t.external_content_id = e.post_id and t.metadata_synced_at is not null and t.collection_status = 'Active' loop
        perform private.lock_authors(s.workspace_id, true);
        v_added := v_added + (private.store_meta_comments(s.workspace_id, e.platform, s.id, jsonb_build_array(jsonb_build_object(
          'id', e.comment_id, 'parent_id', e.parent_id, 'author_id', e.author_id, 'text', e.text, 'published_at', e.published_at)), true))[1];
      end loop;
    end if;
  end loop;
  perform private.end_workflow();
  return jsonb_build_object('stored', v_added, 'removed', v_deleted);
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. No person profiles and no leads from imported commenters
-- -----------------------------------------------------------------------------
create or replace function private.guard_meta_commenter()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Facebook and Instagram commenters cannot be linked to a person profile' using errcode = 'object_not_in_prerequisite_state';
end;
$$;
create trigger social_identities_guard_meta before insert or update on public.social_identities
  for each row when (new.platform in ('Facebook', 'Instagram') and new.platform_user_id like 'hashed:%'
                     and (new.person_profile_id is not null or new.candidate_profile_id is not null))
  execute function private.guard_meta_commenter();

-- -----------------------------------------------------------------------------
-- 10. Shared functions that must know the two platforms
-- -----------------------------------------------------------------------------
-- As 0018, plus: the connected Facebook Page or Instagram account, and imported posts.
create or replace function audit.without_youtube_data(p_table text, p_row jsonb, p_data jsonb)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select case
    when p_data is null then null
    when p_table = 'integrations' and p_row ->> 'provider' in ('youtube', 'facebook', 'instagram') then
      p_data || case when p_data ->> 'account_label' is not null then '{"account_label": "[not kept]"}'::jsonb else '{}'::jsonb end
             || case when p_data ->> 'last_error' is not null then '{"last_error": "[not kept]"}'::jsonb else '{}'::jsonb end   -- can name a video
             || case when jsonb_typeof(p_data -> 'config') = 'object'
                     then jsonb_build_object('config', (p_data -> 'config') - array['channel_id', 'uploads_playlist_id', 'handle', 'thumbnail_url', 'page_id', 'page_name', 'instagram_id']) else '{}'::jsonb end
    when p_table = 'content_sources' and (p_row ->> 'metadata_synced_at' is not null or p_row ->> 'from_youtube' = 'true' or p_row ->> 'from_meta' = 'true') then
      p_data || coalesce((select jsonb_object_agg(d.key, '[not kept]') from jsonb_each_text(p_data) d
                          where d.value is not null and d.key in ('url', 'external_content_id', 'channel_external_id', 'title', 'account_name', 'description', 'thumbnail_url',
                            'view_count', 'like_count', 'comment_count', 'comment_count_at_sync', 'ingestion_error')), '{}'::jsonb)
    else p_data end
$$;

-- As 0018, plus: Facebook and Instagram posts of the account that is connected now, and only those the job listed.
create or replace function private.source_is_due(s public.content_sources, r public.ingestion_runs)
returns boolean
language sql stable
set search_path = ''
as $$
  select s.workspace_id = r.workspace_id and s.integration_id = r.integration_id and case when r.kind in ('facebook_sync', 'instagram_sync')
           then s.platform = case r.kind when 'facebook_sync' then 'Facebook' else 'Instagram' end::public.platform and s.metadata_synced_at is not null
            and s.channel_external_id = (select private.meta_account(i.provider, i.config) from public.integrations i where i.id = r.integration_id)
            and (not r.params ? 'max_posts' or coalesce(r.params -> 'item_ids' ? s.external_content_id, false))
           else s.platform = 'YouTube' end
     and s.collection_status = 'Active' and s.last_ingestion_run_id is distinct from r.id
     and (r.params ->> 'source_id' is null or s.id = (r.params ->> 'source_id')::uuid)
     and (not r.params ? 'video_ids' or r.params -> 'video_ids' ? s.external_content_id)
     and (r.params ->> 'from' is null or s.published_at >= (r.params ->> 'from')::timestamp at time zone 'UTC')
     and (r.params ->> 'to' is null or s.published_at < ((r.params ->> 'to')::date + 1)::timestamp at time zone 'UTC')
     and ((r.params ->> 'full_refresh')::boolean
          or s.ingestion_status not in ('complete', 'comments_disabled', 'unavailable')
          or s.comment_count is distinct from s.comment_count_at_sync
          or s.ingestion_checked_at is null
          or s.ingestion_checked_at < now() - interval '14 days');
$$;

-- As 0018, plus: Facebook and Instagram, and there also replies to replies.
create or replace function private.delete_replies_to(p_workspace uuid, p_identities uuid[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_n integer;
begin
  with recursive thread as (
  select r.id, r.external_comment_id, r.workspace_id, r.content_source_id, r.social_identity_id, s.platform
  from public.comments r, public.comments c, public.content_sources s
  where c.workspace_id = p_workspace and c.social_identity_id = any (p_identities)
    and s.workspace_id = c.workspace_id and s.id = c.content_source_id and s.platform in ('YouTube', 'Facebook', 'Instagram')
    and r.workspace_id = c.workspace_id and r.content_source_id = c.content_source_id
    and (r.external_parent_id = c.external_comment_id or r.parent_comment_id = c.id)
  union
  select r.id, r.external_comment_id, r.workspace_id, r.content_source_id, r.social_identity_id, t.platform
  from thread t join public.comments r on r.workspace_id = t.workspace_id and r.content_source_id = t.content_source_id
    and (r.external_parent_id = t.external_comment_id or r.parent_comment_id = t.id)
  where t.platform <> 'YouTube'   -- YouTube has one level of replies
  )
  delete from public.comments r using thread t
  where r.id = t.id and r.social_identity_id <> all (p_identities);   -- their own are deleted and counted by the caller
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- As 0015, plus: comments of Facebook and Instagram never leave for the AI service.
create or replace function public.claim_comments_for_classification(p_run uuid, p_lease uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run      public.ingestion_runs;
  v_day_left integer;
  v_job_left integer;
  v_items    jsonb;
begin
  v_run := private.touch_run(p_run, p_lease, null, 0);
  select w.ai_daily_classification_limit - (
           select count(*) from public.ai_analyses a
           where a.workspace_id = w.id and a.task = 'comment_classification'
             and a.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')
  into v_day_left from public.workspaces w where w.id = v_run.workspace_id;
  v_job_left := (v_run.params ->> 'max_items')::integer - v_run.items_fetched;
  if v_job_left <= 0 then
    return jsonb_build_object('comments', '[]'::jsonb, 'reason', 'job_limit');
  end if;
  if v_day_left <= 0 then
    return jsonb_build_object('comments', '[]'::jsonb, 'reason', 'daily_limit');
  end if;

  with picked as (
    select c.id from public.comments c
    where c.workspace_id = v_run.workspace_id and c.processing_status = 'Pending Classification'
      and c.classification_attempts < 3 and c.removed_from_source_at is null
      and not exists (select 1 from public.content_sources m where m.id = c.content_source_id and m.platform in ('Facebook', 'Instagram'))
      and (c.classification_claimed_until is null or c.classification_claimed_until < now())
      and (v_run.params ->> 'source_id' is null or c.content_source_id = (v_run.params ->> 'source_id')::uuid)
    order by c.published_at desc, c.id
    limit least(greatest(p_limit, 1), 20, v_job_left, v_day_left)
    for update skip locked
  ), claimed as (
    update public.comments c set classification_claimed_until = now() + interval '5 minutes'
    from picked where c.id = picked.id returning c.*
  )
  select jsonb_agg(jsonb_build_object('id', c.id, 'text', c.comment_text, 'video_title', s.title,
                                      'parent_text', left(p.comment_text, 500)))
  into v_items
  from claimed c
  join public.content_sources s on s.id = c.content_source_id
  left join public.comments p on p.id = c.parent_comment_id;
  return jsonb_build_object('comments', coalesce(v_items, '[]'::jsonb), 'reason', case when v_items is null then 'none' end);
end;
$$;

-- As 0015, plus: comments of Facebook and Instagram are not counted as YouTube's.
create or replace function public.ingestion_overview(p_workspace uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'videos',            (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.metadata_synced_at is not null),
    'failed_videos',     (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.ingestion_status = 'failed'),
    'comments_disabled', (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.ingestion_status = 'comments_disabled'),
    'unavailable_videos',(select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.ingestion_status = 'unavailable'),
    'comments', c.total, 'pending', c.pending, 'classification_failed', c.failed, 'needs_refresh', c.stale)
  from (
    select count(*) filter (where c.last_seen_at is not null) as total,
           count(*) filter (where c.processing_status = 'Pending Classification' and c.classification_attempts < 3
                              and c.removed_from_source_at is null) as pending,
           count(*) filter (where c.processing_status = 'Pending Classification' and c.classification_attempts >= 3) as failed,
           count(*) filter (where c.last_seen_at < now() - interval '25 days') as stale
    from public.comments c where c.workspace_id = p_workspace
      and not exists (select 1 from public.content_sources m where m.id = c.content_source_id and m.platform in ('Facebook', 'Instagram'))) c;
$$;

-- As 0019, plus: every Meta connection and everything imported from Meta is removed, because deletions that
-- Meta sent after the backup are not on any list. It can be imported again.
create or replace function private.after_restore(p_list jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws       uuid := (p_list ->> 'workspace_id')::uuid;
  v_profiles uuid[];
  v_other    uuid;
  v_added    integer;
  v_jobs     integer;
  v_erased   integer := 0;
  v_result   jsonb;
begin
  if p_list is null or p_list ->> 'format' is distinct from 'channeliam-erasure-list-1'
     or jsonb_typeof(p_list -> 'accounts') is distinct from 'array' or jsonb_typeof(p_list -> 'profiles') is distinct from 'array' then
    raise exception 'This is not an erasure list. Without it, erased people could come back' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = v_ws) then
    raise exception 'The list belongs to a workspace that is not in this database' using errcode = 'invalid_parameter_value';
  end if;

  -- A restored job would go on importing.
  update public.ingestion_runs
  set status = 'failed', outcome_code = 'cancelled', error = 'Stopped after a backup was restored', finished_at = now(),
      cursor = null, lease_token = null, lease_expires_at = null
  where status in ('queued', 'running');
  get diagnostics v_jobs = row_count;

  perform private.drop_meta_connection(i.id, true, 'A backup was restored') from public.integrations i where i.provider in ('facebook', 'instagram');

  insert into private.erased_identities (workspace_id, platform, id_hash, erased_at)
  select v_ws, x.platform, x.code, coalesce(x.erased_at, now())
  from jsonb_to_recordset(p_list -> 'accounts') as x(platform public.platform, code text, erased_at timestamptz)
  on conflict do nothing;
  get diagnostics v_added = row_count;
  select coalesce(array_agg(x::uuid), '{}') into v_profiles from jsonb_array_elements_text(p_list -> 'profiles') x;

  v_erased := private.reapply_erasures(v_ws, v_profiles);
  -- Keeps the record for the next list, also of profiles this backup did not contain.
  insert into audit.audit_log (workspace_id, actor_kind, table_name, record_id, action)
  select v_ws, 'system', 'person_profiles', p.id, 'erase_person' from unnest(v_profiles) p(id)
  where not exists (select 1 from audit.audit_log a where a.workspace_id = v_ws and a.table_name = 'person_profiles'
                    and a.record_id = p.id and a.action = 'erase_person');
  for v_other in select w.id from public.workspaces w where w.id <> v_ws loop
    v_erased := v_erased + private.reapply_erasures(v_other);
  end loop;

  v_result := jsonb_build_object('list_exported_at', p_list -> 'exported_at', 'codes_added', v_added, 'people_erased_again', v_erased,
    'jobs_stopped', v_jobs, 'expired_youtube_data', private.purge_expired_youtube_data(), 'old_records', private.purge_old_records());

  if exists (select 1 from public.person_profiles where id = any (v_profiles))
     or exists (select 1 from public.social_identities i join private.erased_identities x on x.workspace_id = i.workspace_id
                and x.platform = i.platform and x.id_hash = private.identity_hash(i.workspace_id, i.platform, i.platform_user_id)) then
    raise exception 'Erased data is still present. Nothing was changed; do not open the app';
  end if;
  insert into audit.audit_log (workspace_id, actor_kind, table_name, action, new_data)
  values (v_ws, 'system', 'workspaces', 'after_restore', v_result);
  return v_result;
end;
$$;

-- Totals per platform. SECURITY INVOKER: the caller's RLS applies.
create or replace function public.meta_overview(p_workspace uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_object_agg(lower(p.platform::text), jsonb_build_object(
    'posts', (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = p.platform and s.metadata_synced_at is not null),
    'failed_posts', (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = p.platform and s.ingestion_status = 'failed'),
    'comments', c.total, 'replies', c.replies, 'needs_refresh', c.stale))
  from unnest(array['Facebook', 'Instagram']::public.platform[]) as p(platform)
  cross join lateral (
    select count(*) as total, count(*) filter (where c.interaction_type = 'reply') as replies,
           count(*) filter (where c.last_seen_at < now() - interval '25 days') as stale
    from public.comments c join public.content_sources s on s.workspace_id = c.workspace_id and s.id = c.content_source_id
    where c.workspace_id = p_workspace and s.platform = p.platform and c.last_seen_at is not null) c
$$;
revoke all on function public.meta_overview(uuid) from public, anon, service_role;
grant execute on function public.meta_overview(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 11. Nightly deletion
-- -----------------------------------------------------------------------------
create or replace function private.purge_expired_meta_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cut    constant timestamptz := now() - interval '28 days';
  v_ws     uuid;
  v_n      integer[];
  v_k      integer;
  v_counts jsonb;
  v_result jsonb := '{}'::jsonb;
begin
  delete from private.meta_logins where expires_at < now() and window_start < now() - interval '1 hour';
  delete from private.meta_events where received_at < now() - interval '3 days';
  perform private.begin_workflow('ingestion');
  for v_ws in select w.id from public.workspaces w order by w.id loop
    perform private.lock_authors(v_ws);
    v_n := '{}';
    -- Not confirmed for 28 days, or a full reading no longer found it on the platform.
    delete from public.comments c using public.content_sources s
    where c.workspace_id = v_ws and s.workspace_id = c.workspace_id and s.id = c.content_source_id and s.platform in ('Facebook', 'Instagram')
      and (c.last_seen_at < v_cut or (c.last_seen_at is not null and c.removed_from_source_at is not null));
    get diagnostics v_k = row_count; v_n := v_n || v_k;
    v_n := v_n || private.delete_orphan_commenters(v_ws);

    update public.ingestion_runs j
    set params = (j.params - 'item_ids') || '{"expired": true}', cursor = null,
        error = case when j.error is not null or j.status in ('queued', 'running') then 'Details removed after 28 days' end,
        outcome_code = case when j.status in ('queued', 'running') then 'expired' else j.outcome_code end,
        status = case when j.status in ('queued', 'running') then 'failed'::public.run_status else j.status end,
        finished_at = coalesce(j.finished_at, now()), lease_token = null, lease_expires_at = null
    where j.workspace_id = v_ws and j.kind in ('facebook_sync', 'instagram_sync') and not j.params ? 'expired'
      and case when j.status in ('queued', 'running') then j.updated_at else coalesce(j.finished_at, j.created_at) end < v_cut;
    get diagnostics v_k = row_count; v_n := v_n || v_k;

    delete from public.content_sources s
    where s.workspace_id = v_ws and s.platform in ('Facebook', 'Instagram') and s.from_meta
      and coalesce(s.metadata_synced_at, '-infinity') < v_cut
      and not exists (select 1 from public.comments c where c.workspace_id = s.workspace_id and c.content_source_id = s.id)
      and not exists (select 1 from public.ingestion_runs j where j.workspace_id = s.workspace_id
                      and j.id = s.last_ingestion_run_id and j.status in ('queued', 'running'));
    get diagnostics v_k = row_count; v_n := v_n || v_k;

    -- Rows a member typed in, and posts that still have fresh comments, stay without the platform's details.
    update public.content_sources s
    set title = s.platform || ' post', account_name = s.platform::text, description = null, published_at = null, like_count = null,
        comment_count = null, comment_count_at_sync = null, metadata_synced_at = null, channel_external_id = null, ingestion_error = null,
        ingestion_status = case when s.ingestion_status = 'unavailable' then 'unavailable' else 'not_synced' end
    where s.workspace_id = v_ws and s.platform in ('Facebook', 'Instagram') and s.metadata_synced_at < v_cut;
    get diagnostics v_k = row_count; v_n := v_n || v_k;

    -- Meta ends the access after about 90 days without a new sign-in. The card then asks to reconnect.
    update public.integrations g set status = 'Token Expired', last_error = 'The permission given at sign-in has run out. Reconnect the account.'
    where g.workspace_id = v_ws and g.provider in ('facebook', 'instagram') and g.status = 'Connected' and g.token_expires_at < now();

    if (select sum(x) from unnest(v_n) x) > 0 then
      v_counts := jsonb_build_object('comments', v_n[1], 'identities', v_n[2], 'jobs_cleared', v_n[3], 'posts_deleted', v_n[4], 'posts_cleared', v_n[5]);
      insert into audit.audit_log (workspace_id, actor_kind, table_name, action, new_data)
      values (v_ws, 'system', 'comments', 'meta_expiry', v_counts);
      v_result := v_result || jsonb_build_object(v_ws::text, v_counts);
    end if;
  end loop;
  perform private.end_workflow();
  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- 12. Rights
-- -----------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'begin_meta_login(uuid, uuid, text, text)', 'use_meta_state(uuid, uuid, text, text)',
    'save_meta_login(uuid, uuid, text, text, text, text[], timestamptz)', 'get_meta_login(uuid, uuid, text)',
    'save_meta_connection(uuid, uuid, text, jsonb, text)', 'get_meta_connection(uuid, text)',
    'record_meta_check(uuid, text, text, text, text, integer)', 'forget_meta_user(text)', 'claim_meta_run(uuid, text)',
    'finish_meta_run(uuid, uuid, text, text, integer)', 'upsert_meta_posts(uuid, uuid, jsonb, jsonb, integer)',
    'upsert_meta_comments(uuid, uuid, uuid, jsonb, jsonb, integer)', 'process_meta_events(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['authorize_meta_action(uuid, text, text)', 'disconnect_meta(uuid, text, boolean)',
    'start_meta_run(uuid, text, jsonb)', 'resume_meta_run(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
revoke all on function private.drop_vault_secret(), private.meta_provider(text), private.meta_platform(public.integration_provider),
  private.meta_account(public.integration_provider, jsonb), private.meta_status(text), private.meta_user_hash(text),
  private.assert_no_meta_job(uuid, public.integration_provider), private.delete_orphan_commenters(uuid),
  private.drop_meta_connection(uuid, boolean, text), private.meta_job(public.ingestion_runs),
  private.store_meta_comments(uuid, public.platform, uuid, jsonb, boolean), private.guard_meta_commenter(),
  private.purge_expired_meta_data() from public, anon, authenticated, service_role;

-- 20:35 UTC = 02:05 in India, between the two jobs of 0017 and 0019.
select cron.schedule('meta-data-expiry', '35 20 * * *', 'select private.purge_expired_meta_data()');
