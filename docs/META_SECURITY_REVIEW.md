# Security and privacy review: Facebook and Instagram

Written 2026-12-26 by the same assistant that built the integration. It is **not** an independent audit, a legal review or a statement that Meta's terms are met. Everything was checked locally, with a fake Meta server and made-up data.

## Result

No open critical or high finding in the code. **Not ready to collect data:** the privacy policy, the legal review and Meta's App Review are missing. Importing is switched off in the database until then.

## The twelve requirements

| # | Requirement | How it is met |
|---|---|---|
| 1 | No API secrets in the frontend | The built website contains none. Vercel gets no new variable |
| 2 | Tokens in secure server storage | Supabase Vault. Only server functions can read them. Replaced and removed tokens are deleted from Vault |
| 3 | No unnecessary commenter data | Names are never requested. Webhooks send names, and they are dropped before saving |
| 4 | No profile pictures or links | Never requested, no field is filled |
| 5 | No individual profiles | A database trigger blocks linking these commenters to a person profile |
| 6, 7 | No lead scoring, no automatic leads | No such code. A lead needs a profile, see 5 |
| 8 | Platform deletion requests | "Remove app" and "Delete my data" delete the connection, token and imported data. A Facebook comment removal deletes the comment and its replies |
| 9 | Retention and erasure | 28 days without confirmation, then deleted nightly. Erased people do not come back. After a restore, all Meta data is removed |
| 10 | Workspace RLS | Existing policies unchanged. New tables are private, without any access from the browser |
| 11 | AI classification off | The queue never takes Facebook or Instagram comments, even if it is switched on for YouTube |
| 12 | Honest wording | The app and documents say "pseudonymous", never "anonymous", for Meta data |

## Attacks considered

| Attack | Protection |
|---|---|
| Someone tricks the owner into connecting a foreign account | Random state, stored only as a hash, works once, for 10 minutes, for the same person, workspace and platform |
| A token of another app is passed in | Meta is asked which app it belongs to |
| The browser sends another Page's ID | The list of Pages is read again from Meta. Later the ID comes from the database only |
| Another workspace, or a lower role | Checked in the database with the caller's own sign-in |
| Fake webhook or deletion request | Signature checked over the raw message, before reading it |
| The same event twice, or "added" after "removed" | Remembered as hashes for 3 days |
| Token in logs | Errors use our own texts. Addresses, answers and tokens are never logged |
| Stolen token used elsewhere | Every request carries a proof made with the app secret. *Require app secret* must be switched on in Meta |

## Found and fixed during this work

| Finding | Severity |
|---|---|
| An import without a post limit imported nothing | Medium |
| Test and disconnect trusted a Page ID from the browser | Medium |
| Any admin could connect an account, not only the owner | Medium |
| Restoring a backup could have brought back data that Meta had asked us to delete | Medium |
| Erasing a person left replies to replies behind | Medium |
| Hidden like counts were saved as 0 | Low |
| The new functions were missing in `config.jsonc`, so the gateway would have refused Meta's calls | Low |
| The link we give Meta for a deletion request showed nothing about the deletion | Low |

## Still open

| # | Finding | Severity | What to do |
|---|---|---|---|
| 1 | Privacy policy covers only YouTube, is a draft and unpublished | **Blocks collection** | Legal review, then extend and publish |
| 2 | No working privacy mailbox. Commenters are not users of our app, so they can only reach us there | **Blocks collection** | Set up and test |
| 3 | 28 days copies the YouTube rule. Meta names no number | Legal decision | Confirm |
| 4 | Vault and the CLI sign-in could not be checked in production today | Check before release | [Checklist, part B](META_DEPLOYMENT_CHECKLIST.md) |
| 5 | Data left after "Disconnect" without deleting is no longer tied to the person who connected. A later "Delete my data" does not reach it. It goes after 28 days | Low | Tick "also delete", or decide in the legal review |
| 6 | Meta reports no deletion of Instagram comments. A deleted one can stay up to 28 days | Low, limit of Meta | Mention in the policy |
| 7 | An unused sign-in token stays encrypted in Vault until the next nightly run. The code refuses it after 30 minutes | Low | Accept |
| 8 | An old signed deletion request could be sent again by someone who captured it. It would only disconnect and delete | Low | Accept |
| 9 | The connection depends on the person who connected. If they leave, it keeps working until Meta ends it | Low | Reconnect with another person |
| 10 | Comment text can contain names, phone numbers or sensitive details | Inherent | Covered by retention, erasure and access rules |
| 11 | The hash of the Meta user ID could be guessed by trying all IDs. It is only in a private table | Low | Accept |

## Not proven

- Nothing was run against the real Meta. Field names, limits and permissions come from the documentation.
- The functions were tested in Node, not in Supabase's own runtime.
- The database tests use a stand-in for Vault and the scheduler.
- An independent security review has not taken place.
