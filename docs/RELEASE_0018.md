# Release checklist: restricted first YouTube import (migrations 0018 and 0019)

Status on 2026-12-24: 0018 and 0019 are applied to production and `youtube-sync` version 2 is deployed. **The website is not merged yet.** No import has been run.

## What changes

| Rule | Where it is enforced |
|---|---|
| A sync needs 1–2 chosen videos and both dates (31 days at most, UTC) | `start_ingestion_run`; storing anything else is refused in `upsert_youtube_videos` |
| At most 100 comments per import, replies included | `upsert_youtube_comments` |
| Only the owner, with two-step verification, starts or resumes. Owners, admins and analysts can still cancel | `authorize_integration_action`, `cancel_ingestion_run` |
| AI classification cannot be started | `authorize_integration_action` |
| Commenters are stored as a one-way code: no name, picture, link or channel ID | `upsert_youtube_comments` |
| Channel name, handle and picture are cleared after 28 days. Test Connection renews them | `purge_expired_youtube_data`, `refresh_youtube_channel` |
| After 28 days YouTube IDs go too: imported videos are deleted and old jobs lose their video and comment IDs. The channel connection ends unless Test Connection or a sync confirmed it | `purge_expired_youtube_data` |
| Erasing a commenter also deletes the replies to their comments | `erase_person`, `erase_identity`, `upsert_youtube_comments` |
| The audit log keeps no YouTube names, titles, figures, IDs or error messages. Existing copies of the channel details are removed | `audit.log_change`, one update in 0018 |

| Old notifications, import jobs, log entries and error messages are removed every night ([periods](DATA_RETENTION.md)) | `purge_old_records` (0019) |
| Erased people can be removed again after a [restored backup](BACKUP_RESTORATION_PRIVACY_PROCEDURE.md) | `after_restore`, `get_erasure_list` (0019) |

Two switches on `public.integrations`, `pilot_mode` (on) and `store_commenter_names` (off), control this. No page or function changes them. Ending the pilot needs a new migration.

Not covered: a comment's text can itself name someone. The limit is per import, so several imports can add up to more than 100. Videos typed in by a member keep their ID.

**Press Test Connection at least every 28 days.** Otherwise the channel must be connected again. The first deadline is 28 days after the channel was connected.

An imported video that expires also loses its type and on/off setting. A later sync adds it again as active.

## Before release (owner)

- [ ] Legal review of `src/pages/Privacy.tsx`: company name, periods, YouTube processing.
- [ ] Create the mailbox privacy@channeliam.com and name who reads it. Test it, then set `CONTACT`. Only after both, set `DRAFT` to `false`.
- [ ] Approve the periods and roles in the two documents linked above.
- [ ] Decide the open policy questions (consent for stored comments, individual commenters as leads, YouTube's amendment for sentiment and categories).
- [ ] Choose the exact video or videos and note their publish dates.

## Order: this matters

Each step needs its own approval.

1. **Done 2026-12-24.** **Back up, then apply 0018 and 0019 together.** Use the files of the commit that was tested, never commit `ea96cc2`: its 0018 lacks later fixes. Until step 2 is done, the live page's Sync Now is refused by the database.
2. **Done 2026-12-24.** **Deploy `youtube-sync`.** Never before step 1: with the old database the video choice is ignored and the whole channel is imported.
3. **Merge to `main`** (deploys the website). While `DRAFT` is true, `/privacy` shows only a short notice. Never before step 1: the page reads a column that 0018 adds.

## Checks after release (read-only)

- [x] `select pilot_mode, store_commenter_names, channel_synced_at from public.integrations where provider = 'youtube';` gives `true`, `false` and a date.
- [ ] `select count(*) from audit.audit_log where table_name = 'integrations' and new_data ->> 'account_label' not in ('[not kept]');` gives 0.
- [ ] The Sources page shows "Pilot import", with Include comments not ticked.
- [x] `select jobname, schedule, active from cron.job;` shows `youtube-data-expiry` and `nightly-cleanup`, both active.
- [ ] Settings, Erasure list: the download works and the list is empty.
- [x] Still 0 jobs, videos, comments and accounts.

## First import (separate approval, naming the videos)

1. One video, comments not ticked. Check that one video appears.
2. The same video with a small comment limit. Check the number, that commenters show as codes, and that there are 0 profiles, leads and AI results.

## Going back

Run `supabase/rollback/0019_down.sql` first, then `0018_down.sql`. The website must go back too: its Settings page calls a function of 0019. `0018_down.sql` restores the previous functions, **including the unlimited import**. Disconnect the channel first.
