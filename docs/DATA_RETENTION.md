# What is kept, and for how long

Status on 2026-12-24: built in migrations 0018 and 0019 and tested locally. Both have been in production since that day. The periods are proposals until the legal review.

| Record | Kept for | Removed by |
|---|---|---|
| YouTube comments, commenter codes, video and channel details, YouTube IDs | 28 days after the last refresh | `purge_expired_youtube_data`, 02:00 India time |
| Video and comment IDs inside old import jobs | 28 days | the same |
| Error messages about YouTube videos or the connection | 28 days | `purge_old_records`, 02:15 India time |
| Finished import jobs | 90 days | the same |
| Notifications | 90 days | the same |
| Change log | 24 months | the same |
| Codes of erased commenters | As long as the workspace exists. Without them the comments could be imported again | Not removed |
| Exported files | 2 days, by the member who made them | **The app cannot do this** |
| Backups | 30 days, see the [restore procedure](BACKUP_RESTORATION_PRIVACY_PROCEDURE.md) | By hand |

The periods for jobs, notifications and the change log are rows in `workspace_retention_policies`. The change log cannot be set below 24 months. Every clean-up that removes something writes one log entry with counts.

## What the change log does not contain

- YouTube names, titles, IDs, links, figures and error messages (0018).
- Anything about an erased person except an internal ID and counts.
- What someone typed into a filter before an export. Only the names of the filters are kept (0019).

## Exported files

- The app stores no exports. A file exists only on the computer of the member who downloaded it.
- Two days, because the data in a file can already be 28 days old and YouTube allows 30.
- With live data the file name ends in `_delete-by-` and the date, and the app shows a reminder.
- The change log records who exported what kind of data, when, and how many rows.
- **Deleting data in the app does not delete files already downloaded.** After erasing someone, ask the members who exported comments to delete their files.

## Not covered yet

- `unqualified_comments`, `unqualified_identities`, `rejected_profiles` and `ai_raw_outputs` have periods that no job applies. Comments from YouTube are not affected. Profiles and AI results do not exist while the pilot is on. Build this before turning those features on.
- Notes and records that members type in have no period.
- Technical logs at Supabase and Vercel follow the plan of each account.
