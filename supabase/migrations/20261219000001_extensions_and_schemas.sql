-- =============================================================================
-- 0001 · Extensions, schemas and default-deny privileges
-- Channeliam Audience Intelligence (dedicated project; no CRM dependency)
--
-- * Extensions needed by migrations 0001-0004 only. pg_cron, pg_net and pgmq are
--   enabled in the later queues/cron migration, where they are first used.
-- * `private` and `audit` schemas are NOT exposed through the Data API.
-- * Default privileges are revoked so that nothing created later is reachable by
--   `anon` / `authenticated` without an explicit GRANT in its own migration.
-- =============================================================================

create extension if not exists pg_trgm with schema extensions;
create extension if not exists citext  with schema extensions;

-- -----------------------------------------------------------------------------
-- Internal schemas
-- -----------------------------------------------------------------------------
create schema if not exists private;
create schema if not exists audit;

comment on schema private is 'Internal helpers (RLS functions, triggers, secrets references). Not exposed via the Data API.';
comment on schema audit   is 'Append-only audit trail. Not exposed via the Data API; read through public.get_audit_log().';

revoke all on schema private from public, anon, authenticated;
revoke all on schema audit   from public, anon, authenticated;

-- RLS policies evaluated as `authenticated` call private.* helper functions, which
-- requires USAGE on the schema. EXECUTE is still granted per function.
grant usage on schema private to authenticated, service_role;
grant usage on schema audit   to service_role;

-- -----------------------------------------------------------------------------
-- Default-deny: objects created by `postgres` in `public` get no automatic
-- privileges for the API roles. Each migration grants exactly what it needs.
-- (`service_role` keeps its defaults: it is server-side only.)
-- -----------------------------------------------------------------------------
alter default privileges for role postgres in schema public revoke all     on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all     on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- PostgreSQL grants EXECUTE on every new function to PUBLIC through a database-wide
-- default that a per-schema REVOKE cannot remove. Revoke it globally for objects
-- created by postgres; every function is then granted explicitly to the roles that
-- need it (verified by tests/database/0001).
alter default privileges for role postgres revoke execute on functions from public;

-- -----------------------------------------------------------------------------
-- Shared trigger function: maintain updated_at
-- -----------------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function private.set_updated_at() is 'BEFORE UPDATE trigger: sets updated_at = now().';
