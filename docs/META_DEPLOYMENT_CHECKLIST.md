# Release checklist: Facebook and Instagram

Status 2026-12-26: **nothing on this list has been done.** Each step in production needs its own approval. Order: database, functions, website. Never the other way round.

`--remote=aksyfxqvhioespcankxu` belongs in every Supabase command. Other projects on the account must not be touched.

## A. Approvals first

- [ ] Privacy policy covers Facebook and Instagram, is approved by legal and published (Meta needs its address)
- [ ] Privacy mailbox works and is read
- [ ] Legal basis, the 28 days and the use of pseudonymous codes are approved
- [ ] Meta app set up, Business Verification and App Review done ([META_API_SETUP.md](META_API_SETUP.md))

Steps B to E can be done earlier, because importing stays switched off. Nobody should **connect** before the approvals: connecting already stores a token and the names of our own accounts.

## B. Checks before the release (read-only)

- [ ] The Supabase CLI is signed in with the right account
- [ ] Migrations 0001 to 0019 are applied and nothing else is
- [ ] Vault is available. Expected: one row

```sql
select extname, extversion from pg_extension where extname = 'supabase_vault';
```

- [ ] No import is running
- [ ] The nightly jobs `youtube-data-expiry` and `nightly-cleanup` succeeded last night
- [ ] A fresh backup exists, and the erasure list was exported after it

Migration 0021 checks Vault itself and stops without changing anything if it cannot be used.

## C. Database

- [ ] Review what would be applied: exactly 0020 and 0021

```powershell
npx supabase db push --remote=aksyfxqvhioespcankxu --dry-run
```

- [ ] After approval, the same command without `--dry-run`
- [ ] Check: importing is off everywhere, and there are three nightly jobs

```sql
select provider, collection_enabled, pilot_mode from public.integrations where provider in ('facebook', 'instagram');
select jobname, schedule, active from cron.job order by 1;
```

- [ ] The YouTube card and Test Connection still work

0021 replaces six database functions that YouTube also uses. `youtube-sync` itself does not need a new deployment.

## D. Functions

- [ ] You set the secrets in the dashboard ([list](META_API_SETUP.md#6-server-secrets)). Leave `META_WEBHOOKS` out
- [ ] Deploy **by name**. Without names, `classify-comments` would be deployed too, and it must stay off

```powershell
npx supabase functions deploy facebook-oauth facebook-sync instagram-oauth instagram-sync meta-webhook --use-api --remote=aksyfxqvhioespcankxu
```

- [ ] A POST without a signature to `meta-webhook` answers 403
- [ ] `facebook-oauth` without a sign-in answers 401
- [ ] Data deletion and deauthorize addresses are saved in the Meta dashboard

`supabase/config.jsonc` switches off the gateway's own token check for these functions, as for `youtube-sync`. The functions check the caller themselves.

## E. Website

- [ ] Pull request reviewed. `docs/PRIVACY_REVIEW.md` is not in it
- [ ] Merge to `main`, which publishes the website
- [ ] Four cards on Integrations. Facebook and Instagram say "Not Configured" and "switched off"

## F. First connection (after A)

- [ ] The owner connects the Page, then Instagram. Test Connection passes
- [ ] No token appears in the browser's network view

## G. First import (separate approval, with named post dates)

There is deliberately no button. A new, reviewed migration switches importing on for one workspace and one platform:

```sql
update public.integrations set collection_enabled = true
where workspace_id = '<workspace id>' and provider = 'facebook';
```

- [ ] One post, at most 100 comments. Compare with the Page
- [ ] Commenters appear only as codes
- [ ] Pilot mode stays on. Live updates need pilot mode off, so they are a later decision

To switch it off again, set the value to `false`. A running import then stops at its next step.

## Testing

| What | Command |
|---|---|
| Function tests with a fake Meta server | `node --test --experimental-strip-types supabase/tests/functions/meta.test.ts` with `TEST_DB_URL` set to an empty local test database |
| Database tests | [0021_meta_integration.test.sql](../supabase/tests/database/0021_meta_integration.test.sql) |
| Type check | `./node_modules/.bin/tsc.exe --noEmit` |

Never run these against production.

## Rollback

| Problem | Do this |
|---|---|
| Importing must stop | `collection_enabled = false` (see G). Fastest, loses nothing |
| Connection must go | Disconnect on the card, with or without deleting the data |
| Website | Promote the previous deployment in Vercel |
| Functions | `npx supabase functions delete <name> --remote=aksyfxqvhioespcankxu` |
| Database | [0021_down.sql](../supabase/rollback/0021_down.sql), by hand, after website and functions. **Deletes all Facebook and Instagram data and tokens** |

The rollback was tested locally: all functions, tables, rights and jobs are then the same as before 0021. The unused type "Instagram Post" from 0020 stays, because PostgreSQL cannot remove it.

After restoring a backup, `private.after_restore` removes every Meta connection and all Meta data. Deletions that Meta sent after the backup are on no list, so old data must not come back. Connect and import again.
