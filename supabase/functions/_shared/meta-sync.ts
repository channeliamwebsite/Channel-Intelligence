/**
 * One slice of a Facebook or Instagram import. Same design as sync.ts: all state is in the job's
 * cursor, saved in the same transaction as the data it describes.
 *
 * Cursor: { phase: 'posts', page? }
 *         { phase: 'comments' }                                  → pick the next post
 *         { phase: 'comments', source_id, video_id, started_at, page?, last?, threads? }
 * (`video_id` is the shared database function's name for the platform's ID of the item.)
 */
import { ApiError } from './errors.ts';
import { DEFAULT_LIMITS, type Rpc, type Run, type SliceLimits, type SliceResult } from './jobs.ts';
import type { Connection, MetaClient, MetaComment, Provider } from './meta.ts';
import { stopAfterError } from './sync.ts';

/** Problems that would hit every post, so the whole job stops. */
const STOPS_JOB = new Set(['token_expired', 'permission_missing', 'rate_limited', 'blocked', 'app_config', 'account_unavailable']);
/** Stop before Meta blocks the app: the limits are shared with everything else the app does. */
const MAX_USAGE = 80;

export async function runMetaSlice(rpc: Rpc, meta: MetaClient, provider: Provider, run: Run, limits: SliceLimits = DEFAULT_LIMITS): Promise<SliceResult> {
  const job = { p_run: run.id, p_lease: run.lease };
  const { from, include_comments: withComments } = run.params;
  const accountId: string = provider === 'facebook' ? run.config.page_id : run.config.instagram_id;
  const deadline = Date.now() + limits.budgetMs;
  let cursor: Record<string, any> = run.cursor ?? { phase: 'posts' };
  let failuresInARow = 0;

  const finish = async (code: string, error: string | null): Promise<SliceResult> => {
    await rpc('finish_meta_run', { ...job, p_code: code, p_error: error, p_units: meta.takeUnits() });
    return 'done';
  };
  const closePost = async (status: string, error: string | null) => {
    await rpc('finish_comment_source', {
      ...job, p_source: cursor.source_id, p_status: status, p_error: error,
      p_pass_started: status === 'complete' ? cursor.started_at : null, p_units: meta.takeUnits(),
    });
    cursor = { phase: 'comments' };
  };
  /** Saves a page. True = the job's comment limit is reached. The database does the counting. */
  const store = async (comments: MetaComment[]): Promise<boolean> => {
    const saved = await rpc<{ limit_reached?: boolean; cut?: boolean }>('upsert_meta_comments', {
      ...job, p_source: cursor.source_id, p_comments: comments, p_cursor: cursor, p_units: meta.takeUnits(),
    });
    if (!saved.limit_reached) return false;
    await closePost(!saved.cut && cursor.last && !cursor.threads?.length ? 'complete' : 'limited', null);
    return true;
  };
  /** "Not found" can mean the post, or that we lost the account. Only a missing post leads to deletion. */
  const explainMissing = async (token: string): Promise<ApiError> => {
    try {
      if (!(await meta.exists(accountId, token))) return new ApiError('account_unavailable', 'Meta no longer shows the connected account. Test the connection.');
      return (await meta.exists(cursor.video_id, token)) ? new ApiError('meta_error', "Meta could not return this post's comments.")
        : new ApiError('post_gone', 'This post is no longer available.');
    } catch (error) {
      if (error instanceof ApiError) return error;
      throw error;
    }
  };

  try {
    const token = (await rpc<Connection | null>('get_meta_connection', { p_workspace: run.workspace_id, p_provider: provider }))?.token;
    if (!token || !accountId) return await finish('token_expired', 'The account is not connected any more. Reconnect it.');

    for (;;) {
      if (Date.now() > deadline || meta.calls >= limits.maxCalls) {
        await rpc('release_ingestion_run', job);
        return 'continue';
      }
      if (run.quota_left - meta.calls < 9) return await finish('quota_budget', "This workspace's daily request budget is used up. Resume tomorrow.");
      if (meta.usage >= MAX_USAGE) return await finish('rate_limited', `Meta's request limit is ${Math.round(meta.usage)}% used. Resume in about an hour.`);

      try {
        if (cursor.phase === 'posts') {
          const page = await meta.posts(provider, accountId, token, cursor.page);
          // Newest first: a page that is entirely too old ends the search. An empty page says nothing.
          const tooOld = Boolean(from) && page.items.length > 0 && page.items.every((p) => p.published_at && p.published_at.slice(0, 10) < from);
          const next = page.next && !tooOld ? { phase: 'posts', page: page.next } : { phase: 'comments' };
          const saved = await rpc<{ limit_reached: boolean }>('upsert_meta_posts', { ...job, p_posts: page.items, p_cursor: next, p_units: meta.takeUnits() });
          cursor = saved.limit_reached ? { phase: 'comments' } : next;
          if (saved.limit_reached) await rpc('save_run_progress', { ...job, p_cursor: cursor, p_units: 0 });
          failuresInARow = 0;
          continue;
        }

        if (!cursor.source_id) {
          if (!withComments) return await finish('completed', null);
          const next = await rpc<Record<string, any> | null>('next_comment_source', job);
          if (!next) return await finish('completed', null);
          cursor = next;   // read even when the count says 0: Meta leaves some comments out of its counts
        }

        const threads: { id: string; page: string }[] = cursor.threads ?? [];
        if (threads.length > 0) {
          const [thread, ...rest] = threads;
          const page = await meta.replies(thread.id, token, thread.page).catch((error) => {
            // The comment was deleted while we were reading: nothing left to fetch.
            if (error instanceof ApiError && error.code === 'not_found') return { items: [], next: undefined };
            throw error;
          });
          cursor = { ...cursor, threads: page.next ? [{ id: thread.id, page: page.next }, ...rest] : rest };
          if (await store(page.items)) return await finish('comment_limit', null);
        } else if (cursor.last) {
          await closePost('complete', null);
        } else {
          const page = await meta.comments(provider, cursor.video_id, token, cursor.page);
          cursor = { ...cursor, page: page.next, last: !page.next, threads: page.more };
          if (await store(page.items)) return await finish('comment_limit', null);
        }
        failuresInARow = 0;
      } catch (caught) {
        if (!(caught instanceof ApiError)) throw caught;
        const error = caught.code === 'not_found'
          ? (cursor.phase === 'posts' ? new ApiError('account_unavailable', 'Meta no longer shows the connected account. Test the connection.') : await explainMissing(token))
          : caught;
        if (STOPS_JOB.has(error.code)) return await finish(error.code, error.message);
        if (cursor.phase === 'posts') return await finish(error.code, error.message);
        if (error.code === 'post_gone') await closePost('unavailable', error.message);
        else {
          await closePost('failed', error.message);
          failuresInARow++;
          if (failuresInARow >= 3) return await finish(error.code, `${error.message} The import stopped after three posts in a row failed; resume it later.`);
        }
      }
    }
  } catch (error) {
    return await stopAfterError(rpc, run, error);
  }
}
