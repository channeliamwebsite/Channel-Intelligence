# Supabase: Channeliam Audience Intelligence

Dedicated backend for this app. It has **no connection to the Channeliam CRM database**.
Design: [docs/BACKEND_ARCHITECTURE.md](../docs/BACKEND_ARCHITECTURE.md), [docs/DATABASE_SCHEMA.md](../docs/DATABASE_SCHEMA.md),
[docs/SECURITY_PLAN.md](../docs/SECURITY_PLAN.md), [docs/AUTH_IMPLEMENTATION_PLAN.md](../docs/AUTH_IMPLEMENTATION_PLAN.md).

| Path | Contents |
|---|---|
| `config.jsonc` | Local stack config: invite-only sign-up, TOTP MFA, 12-character passwords, `auto_expose_new_tables: false`, ports in the 553xx range (54321-54329 are used by other local projects on this machine) |
| `migrations/` | Forward-only SQL migrations |
| `tests/database/` | Plain-SQL tests, one file per migration (no pgTAP dependency) |
| `tests/support/test_helpers.sql` | `tests.ok / throws / lives / rows / as_user / as_anon / as_service / finish` |
| `tests/support/supabase_shim.sql` | **Test-only** stand-in for Supabase roles and `auth.*` on plain PostgreSQL. Never apply it to a Supabase project |
| `scripts/run-db-tests.sh` | Recreates a throwaway database, applies migrations 0001..N, runs tests 0001..N |
| `scripts/restore-drill.sh` | Practises the [restore procedure](../docs/BACKUP_RESTORATION_PRIVACY_PROCEDURE.md) on a local server with made-up people |
| `scripts/check-enum-parity.mjs` | Checks database enums against `src/types` label by label (D4) |

## Running the tests

On a plain PostgreSQL 17 instance (what was used on 2026-12-19, because Docker could not run the stack):

```bash
PG_ADMIN_URL=postgresql://postgres@127.0.0.1:55432/postgres bash supabase/scripts/run-db-tests.sh 4 --shim
node supabase/scripts/check-enum-parity.mjs postgresql://postgres@127.0.0.1:55432/channeliam_test
```

On the Supabase local stack (`npx supabase start`), drop `--shim` and point `PG_ADMIN_URL` at `postgresql://postgres:postgres@127.0.0.1:55322/postgres`.
The script **drops and recreates** the database named by `TEST_DB` (default `channeliam_test`) and refuses any other name.

Nothing here is linked to a hosted project. Applying migrations to staging or production (`supabase db push`) needs explicit approval.
