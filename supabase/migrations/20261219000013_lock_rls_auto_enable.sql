-- =============================================================================
-- 0013 · Lock down public.rls_auto_enable()
--
-- This function was not created by this repository. On the hosted project it
-- exists (owner postgres, SECURITY DEFINER) behind the `ensure_rls` event
-- trigger, which enables RLS on newly created tables, and it is executable by
-- PUBLIC, anon, authenticated and service_role. The Supabase advisor flags it
-- (anon/authenticated_security_definer_function_executable).
--
-- Event triggers do not need EXECUTE to fire, so revoking it keeps the trigger
-- working and only removes /rest/v1/rpc/rls_auto_enable from the API.
-- The function and trigger are left in place. Guarded so the migration is a
-- no-op where the function does not exist (local test databases).
-- =============================================================================
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;
