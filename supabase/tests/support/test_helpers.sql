-- =============================================================================
-- TEST-ONLY helpers (plain SQL; works on Supabase and on plain PostgreSQL).
-- Load inside the test transaction; everything is rolled back afterwards.
--
--   select tests.ok(<bool>, 'description');
--   select tests.throws($$ <sql> $$, '<sqlstate or null>', 'description');
--   select tests.lives($$ <sql> $$, 'description');
--   select tests.rows($$ <select count(*) ...> $$, <expected bigint>, 'description');
--   select tests.as_user('<uuid>', 'aal1'|'aal2');  select tests.as_anon();
--   select tests.as_service();  select tests.as_postgres();
--   select * from tests.finish();   -- raises if any test failed
-- =============================================================================

create schema if not exists tests;
grant usage on schema tests to public;

create table if not exists tests.results (
  n      serial primary key,
  passed boolean not null,
  name   text not null,
  detail text
);
grant select on tests.results to public;

create or replace function tests._record(p_passed boolean, p_name text, p_detail text default null)
returns text
language sql security definer
set search_path = ''
as $$
  insert into tests.results (passed, name, detail) values (coalesce(p_passed, false), p_name, p_detail);
  select case when coalesce(p_passed, false) then 'ok   - ' else 'FAIL - ' end || p_name
         || coalesce(' :: ' || p_detail, '');
$$;

create or replace function tests.ok(p_cond boolean, p_name text)
returns text language sql as $$ select tests._record(p_cond, p_name, case when p_cond is null then 'condition was NULL' end) $$;

-- Runs as the CURRENT role (security invoker), so it tests that role's rights.
create or replace function tests.throws(p_sql text, p_state text, p_name text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return tests._record(false, p_name, 'no error raised');
exception when others then
  if p_state is null or sqlstate = p_state then
    return tests._record(true, p_name);
  end if;
  return tests._record(false, p_name, format('expected %s, got %s: %s', p_state, sqlstate, sqlerrm));
end;
$$;

create or replace function tests.lives(p_sql text, p_name text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return tests._record(true, p_name);
exception when others then
  return tests._record(false, p_name, format('%s: %s', sqlstate, sqlerrm));
end;
$$;

create or replace function tests.rows(p_count_sql text, p_expected bigint, p_name text)
returns text
language plpgsql
as $$
declare
  v bigint;
begin
  execute p_count_sql into v;
  return tests._record(v = p_expected, p_name, case when v is distinct from p_expected then format('expected %s, got %s', p_expected, v) end);
exception when others then
  return tests._record(false, p_name, format('%s: %s', sqlstate, sqlerrm));
end;
$$;

-- Role switching exactly as PostgREST does it: SET ROLE + request.jwt.claims.
create or replace function tests.as_user(p_user uuid, p_aal text default 'aal1')
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function tests.as_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;

create or replace function tests.as_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
end;
$$;

create or replace function tests.as_postgres()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end;
$$;

grant execute on all functions in schema tests to public;

create or replace function tests.finish()
returns table (summary text)
language plpgsql as $$
declare
  v_total int; v_failed int;
begin
  select count(*), count(*) filter (where not passed) into v_total, v_failed from tests.results;
  if v_failed > 0 then
    raise exception '% of % tests FAILED', v_failed, v_total;
  end if;
  return query select format('all %s tests passed', v_total);
end;
$$;
grant execute on function tests.finish() to public;
