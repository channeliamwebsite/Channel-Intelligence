-- Tests for migration 0001: extensions, internal schemas, default-deny privileges.
-- Run by supabase/scripts/run-db-tests.sh inside a transaction that is rolled back.

select tests.ok(exists (select 1 from pg_extension where extname = 'pg_trgm'), 'pg_trgm is installed');
select tests.ok(exists (select 1 from pg_extension where extname = 'citext'),  'citext is installed');
select tests.ok(exists (select 1 from pg_namespace where nspname = 'private'), 'private schema exists');
select tests.ok(exists (select 1 from pg_namespace where nspname = 'audit'),   'audit schema exists');

select tests.ok(not has_schema_privilege('anon', 'private', 'USAGE'),           'anon has no USAGE on private');
select tests.ok(not has_schema_privilege('anon', 'audit', 'USAGE'),             'anon has no USAGE on audit');
select tests.ok(not has_schema_privilege('authenticated', 'audit', 'USAGE'),    'authenticated has no USAGE on audit');
select tests.ok(not has_schema_privilege('authenticated', 'private', 'CREATE'), 'authenticated cannot create objects in private');

-- Default-deny: objects created later by postgres in public are not reachable by API roles.
create table public.__privilege_probe (id int);
select tests.ok(not has_table_privilege('anon', 'public.__privilege_probe', 'SELECT'),          'new public table: no default SELECT for anon');
select tests.ok(not has_table_privilege('authenticated', 'public.__privilege_probe', 'SELECT'), 'new public table: no default SELECT for authenticated');
select tests.ok(has_table_privilege('service_role', 'public.__privilege_probe', 'SELECT'),      'new public table: service_role keeps server-side access');

create function public.__probe_fn() returns int language sql as 'select 1';
select tests.ok(not has_function_privilege('anon', 'public.__probe_fn()', 'EXECUTE'),          'new public function: no default EXECUTE for anon');
select tests.ok(not has_function_privilege('authenticated', 'public.__probe_fn()', 'EXECUTE'), 'new public function: no default EXECUTE for authenticated');

create function private.__probe_fn() returns int language sql as 'select 1';
select tests.ok(not has_function_privilege('authenticated', 'private.__probe_fn()', 'EXECUTE'), 'new private function: no default EXECUTE');

select tests.ok(
  (select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.set_updated_at()'::regprocedure),
  'set_updated_at has an empty search_path');

select * from tests.finish();
