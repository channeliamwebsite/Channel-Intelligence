# Restoring a backup without bringing back erased people

A backup is a copy of the past. Restoring it also restores people we have erased since then, and YouTube data that has expired. This procedure removes both **before anyone uses the app again**.

Status on 2026-12-24: practised locally with made-up people. Migration 0019, which it needs, has been in production since that day. The owner still has to approve the periods and roles below.

## 1. Backups: how they are made and kept

| Kind | How | Kept |
|---|---|---|
| Our own | `pg_dump` by the owner before every migration, in a folder outside the project | At most 30 days, then deleted by hand |
| Supabase | Automatic, depending on the plan. **The project's plan is not confirmed** | Set by the plan |

A backup of the Supabase database restores cleanly only into a Supabase database. Plain PostgreSQL refuses the column setting `pg_attver`; for a local rehearsal, write the backup out as SQL with `pg_restore -f` and remove the lines with `SET (pg_attver=`.

The backup does not contain the sign-in accounts (`auth`) or the nightly jobs. A new project needs both set up again.

Backups contain personal data. Keep them on an encrypted disk with access for the owner only. Never put them in the repository or a shared folder.

## 2. Deletion requests are recorded outside the database

When someone is erased, the database keeps a one-way code of the account and a log entry. A restore overwrites both, so a copy must exist elsewhere:

1. Erase the person.
2. Straight away, open **Settings**, then **Erasure list**, and press **Download list**. Owners and admins with two-step verification can do this.
3. Store the file next to the backups, but not inside them. Keep the newest one. It is always complete, so older ones can be deleted.

The file holds codes, dates and random record IDs, and no names, channel IDs or comments. It is still about people, so protect it like a backup.

**Limit:** this download is a manual step. Anyone erased after the last download is not on the list. Step 3 of the restore covers that.

## 3. Restore

1. **Decide.** The workspace owner approves the restore in writing: which backup, why, and who does it.
2. **Close the app.** Remove access before restoring, for example by pausing the website in Vercel. Tell the members.
3. **Save the newest list.** If the old database still answers, download the list again now. If it does not, compare the date in the newest file (`exported_at`) with the privacy requests received since. Everyone erased later must be erased again by hand in step 7.
4. **Restore** into the database, or into a new project. If the backup is older than migration 0019, apply the missing migrations first.
5. **Clean up.** In the Supabase SQL editor, put the content of the list file between the two `$list$` marks:

   ```sql
   select private.after_restore($list$ ... $list$::jsonb);
   ```

   In one step this stops restored import jobs, puts the codes back, erases everyone on the list again, removes expired YouTube data and old records, and checks that nobody on the list is left. If anything fails, all of it is undone and an error is shown. Without a valid list it refuses to run.
6. **Check**, see section 4.
7. **Erase by hand** anyone found in step 3, and download a new list.
8. **Reopen the app** after the owner confirms the checks. Then make a new backup and delete the one that was restored, because it still contains the erased people.

**Stop if there is no list.** Do not reopen the app. The owner decides, with the privacy requests at hand.

## 4. Checks before anyone gets access again

- [ ] `after_restore` returned a result. `codes_added` and `people_erased_again` are plausible, and `list_exported_at` is the date of the newest file.
- [ ] Running it again returns `"people_erased_again": 0`.
- [ ] `select count(*) from public.comments where last_seen_at < now() - interval '28 days';` gives 0.
- [ ] `select count(*) from public.ingestion_runs where status in ('queued', 'running');` gives 0.
- [ ] `select jobname, schedule, active from cron.job;` shows `youtube-data-expiry` and `nightly-cleanup`, both active.
- [ ] `select pilot_mode, store_commenter_names from public.integrations where provider = 'youtube';` gives `true` and `false`.
- [ ] Members and roles are right. A restore can bring back people who were removed from the team.
- [ ] Sign-in with two-step verification works.

## 5. Safeguards in the database

| Safeguard | What it does |
|---|---|
| `private.after_restore(list)` | The clean-up of step 5. All or nothing |
| `private.nightly_cleanup()` | Every night, erases anyone the database itself knows as erased but who has data again |
| Import | Skips accounts whose code is on the list |

**The database cannot notice by itself that it was restored.** If steps 3 to 5 are skipped, erased people stay visible. That is why the app stays closed until the checks are done.

## 6. Practice

```bash
supabase/scripts/restore-drill.sh
```

The script uses a local server and made-up people. It makes a real `pg_dump`, erases two people, restores the old dump into a second database, runs the clean-up and checks the result. It never connects to production.

- Run it after every migration that changes erasing or importing.
- Once a year, practise with a real backup in a separate, empty Supabase project, and delete that project afterwards.

| Date | What | Result |
|---|---|---|
| 2026-12-24 | `restore-drill.sh`, local, PostgreSQL 17 | Passed |
| | With a real backup | Not done yet |

## 7. Who does what

| Task | Who |
|---|---|
| Approves a restore and the reopening | Workspace owner |
| Restores and runs the clean-up | Developer named by the owner |
| Downloads the list after each erasure | The owner or admin who erased |
| Deletes old backups and lists | Workspace owner |

The names behind these roles are still to be filled in by the owner.
