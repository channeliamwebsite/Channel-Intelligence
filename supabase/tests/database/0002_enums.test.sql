-- Tests for migration 0002: enumerated types.
-- Label-for-label parity with the frontend TypeScript unions (D4) is checked by
-- supabase/scripts/check-enum-parity.mjs, which reads src/types directly.

select tests.rows($$select count(*) from pg_type t join pg_namespace n on n.oid = t.typnamespace
                    where n.nspname = 'public' and t.typtype = 'e'$$, 29, '29 enum types in public');

-- D5: Pending Classification exists and sorts first (the state before AI runs).
select tests.ok(enum_first(null::public.processing_status) = 'Pending Classification',
                'processing_status starts with Pending Classification');

-- D14: no Supabase / Claude integration providers.
select tests.ok(not ('supabase' = any (enum_range(null::public.integration_provider)::text[]))
                and not ('claude' = any (enum_range(null::public.integration_provider)::text[])),
                'integration_provider has no supabase/claude');

-- D2: role set.
select tests.ok(enum_range(null::public.workspace_role)::text[] = array['owner','admin','analyst','reviewer','viewer'],
                'workspace_role = owner, admin, analyst, reviewer, viewer');

-- D15: retention categories include the audit log.
select tests.ok('audit_log' = any (enum_range(null::public.retention_category)::text[]),
                'retention_category includes audit_log');

-- Enum types are usable by the API roles (needed for typed columns and RPC arguments).
select tests.ok(has_type_privilege('authenticated', 'public.workspace_role', 'USAGE'),
                'authenticated can use enum types');

select * from tests.finish();
