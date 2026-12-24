# Release checklist: restricted first YouTube import (migration 0018)

Status on 2026-12-24: built and tested locally. **Not applied, not deployed, not merged.** No import has been run.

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

Two switches on `public.integrations`, `pilot_mode` (on) and `store_commenter_names` (off), control this. No page or function changes them. Ending the pilot needs a new migration.

Not covered: a comment's text can itself name someone. The limit is per import, so several imports can add up to more than 100. Videos typed in by a member keep their ID.

**Press Test Connection at least every 28 days.** Otherwise the channel must be connected again. The first deadline is 28 days after the channel was connected.

An imported video that expires also loses its type and on/off setting. A later sync adds it again as active.

## Before release (owner)

- [ ] Approve the wording in `src/pages/Privacy.tsx`, set `CONTACT`, then set `DRAFT` to `false`.
- [ ] Decide the open policy questions (consent for stored comments, individual commenters as leads, YouTube's amendment for sentiment and categories).
- [ ] Choose the exact video or videos and note their publish dates.

## Order: this matters

Each step needs its own approval.

1. **Back up, then apply 0018.** Until step 2 is done, the live page's Sync Now is refused by the database.
2. **Deploy `youtube-sync`.** Never before step 1: with the old database the video choice is ignored and the whole channel is imported.
3. **Merge to `main`** (deploys the website). Never before step 1: the page reads a column that 0018 adds.

## Checks after release (read-only)

- [ ] `select pilot_mode, store_commenter_names, channel_synced_at from public.integrations where provider = 'youtube';` gives `true`, `false` and a date.
- [ ] `select count(*) from audit.audit_log where table_name = 'integrations' and new_data ->> 'account_label' not in ('[not kept]');` gives 0.
- [ ] The Sources page shows "Pilot import", with Include comments not ticked.
- [ ] Still 0 jobs, videos, comments and accounts.

## First import (separate approval, naming the videos)

1. One video, comments not ticked. Check that one video appears.
2. The same video with a small comment limit. Check the number, that commenters show as codes, and that there are 0 profiles, leads and AI results.

## Going back

`supabase/rollback/0018_down.sql` restores the previous functions, **including the unlimited import**. Disconnect the channel first.
