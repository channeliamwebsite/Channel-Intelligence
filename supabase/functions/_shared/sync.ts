/**
 * One slice of a YouTube sync. All state is in the job's cursor, saved in the same
 * transaction as the data it describes, so a slice can stop or die at any point
 * and the next one continues without losing or duplicating anything.
 *
 * With `video_ids` only those videos are read; with `max_comments` the job ends at that number.
 *
 * Cursor: { phase: 'videos', page? }
 *         { phase: 'comments' }                                  → pick the next video
 *         { phase: 'comments', source_id, video_id, started_at, page?, last?, threads? }
 */
import { ApiError } from './errors.ts';
import { DbError, DEFAULT_LIMITS, type Rpc, type Run, type SliceLimits, type SliceResult } from './jobs.ts';
import { accessDenied, type Video, type YouTubeClient, type YouTubeComment } from './youtube.ts';

/** Problems that would hit every video, so the whole job stops. */
const STOPS_JOB = new Set(['quota_exhausted', 'invalid_key', 'api_not_enabled', 'access_denied']);

/**
 * "Not found" or "forbidden" for a video's comments can mean the video, or the whole API key.
 * Closing a video leads to its data being deleted, so ask YouTube about the video itself first.
 */
async function explainRefusal(yt: YouTubeClient, videoId: string, refusal: ApiError): Promise<ApiError> {
  try {
    if ((await yt.videos([videoId])).length === 0) return new ApiError('video_gone', 'This video is no longer available on YouTube.');
  } catch (error) {
    if (error instanceof ApiError) return error.code === 'forbidden' ? accessDenied() : error;
    throw error;
  }
  return refusal.code === 'forbidden'
    ? new ApiError('comments_disabled', "YouTube does not allow reading this video's comments.")
    : new ApiError('youtube_error', "YouTube could not return this video's comments.");
}

/** Reads only the chosen videos. One that cannot be used stops the job before anything is stored. */
async function selectedVideos(yt: YouTubeClient, run: Run): Promise<Video[]> {
  const { video_ids: ids, from, to } = run.params;
  const videos = await yt.videos(ids);
  for (const id of ids as string[]) {
    const video = videos.find((v) => v.id === id);
    const day = video?.published_at?.slice(0, 10);
    const problem = !video ? 'was not found on YouTube'
      : video.channel_id !== run.config.channel_id ? 'does not belong to the connected channel'
      : !day || (from && day < from) || (to && day > to) ? `was published on ${day ?? 'an unknown date'} (UTC), outside the chosen dates` : null;
    if (problem) throw new ApiError('video_not_allowed', `Video ${id} ${problem}. Nothing was imported.`);
  }
  return videos.filter((v) => ids.includes(v.id));
}

export async function runSyncSlice(rpc: Rpc, yt: YouTubeClient, run: Run, limits: SliceLimits = DEFAULT_LIMITS): Promise<SliceResult> {
  const job = { p_run: run.id, p_lease: run.lease };
  const { from, to, source_id: onlySource, include_comments: withComments, video_ids: selected, max_comments: limit } = run.params;
  const deadline = Date.now() + limits.budgetMs;
  let cursor: Record<string, any> = run.cursor ?? { phase: onlySource ? 'comments' : 'videos' };
  let failuresInARow = 0;

  const finish = async (code: string, error: string | null): Promise<SliceResult> => {
    await rpc('finish_ingestion_run', { ...job, p_code: code, p_error: error, p_units: yt.takeUnits() });
    return 'done';
  };
  const closeVideo = async (status: string, error: string | null) => {
    await rpc('finish_comment_source', {
      ...job, p_source: cursor.source_id, p_status: status, p_error: error,
      p_pass_started: status === 'complete' ? cursor.started_at : null, p_units: yt.takeUnits(),
    });
    cursor = { phase: 'comments' };
  };
  /** Saves a page. True = the job's comment limit is reached, and the video is closed. The database does the counting. */
  const store = async (comments: YouTubeComment[]): Promise<boolean> => {
    const saved = await rpc<{ limit_reached?: boolean; cut?: boolean }>('upsert_youtube_comments', {
      ...job, p_source: cursor.source_id, p_comments: comments, p_cursor: cursor, p_units: yt.takeUnits(),
    });
    if (!saved.limit_reached) return false;
    const readAll = !saved.cut && cursor.last && !cursor.threads?.length;
    await closeVideo(readAll ? 'complete' : 'limited', null);
    return true;
  };

  try {
    for (;;) {
      if (Date.now() > deadline || yt.calls >= limits.maxCalls) {
        await rpc('release_ingestion_run', job);
        return 'continue';
      }
      // A step uses at most two calls of up to three attempts each (a refused call is not retried).
      if (run.quota_left - yt.calls < 6) {
        return await finish('quota_budget', "This workspace's daily YouTube budget is used up. Resume after midnight Pacific time.");
      }

      try {
        if (cursor.phase === 'videos' && selected) {
          const videos = await selectedVideos(yt, run);
          cursor = { phase: 'comments' };
          await rpc('upsert_youtube_videos', { ...job, p_videos: videos, p_cursor: cursor, p_units: yt.takeUnits() });
          continue;
        }
        if (cursor.phase === 'videos') {
          const page = await yt.uploads(run.config.uploads_playlist_id, cursor.page);
          const wanted = page.items.filter((v) => {
            const day = v.published_at?.slice(0, 10);
            return !day || ((!from || day >= from) && (!to || day <= to));
          });
          const videos = await yt.videos(wanted.map((v) => v.id));
          // Uploads are listed newest first: a page that is entirely too old ends the search.
          const tooOld = Boolean(from) && page.items.length > 0
            && page.items.every((v) => v.published_at && v.published_at.slice(0, 10) < from);
          const more = page.next && !tooOld;
          cursor = more ? { phase: 'videos', page: page.next } : { phase: 'comments' };
          await rpc('upsert_youtube_videos', { ...job, p_videos: videos, p_cursor: cursor, p_units: yt.takeUnits() });
          if (!more && !withComments) return await finish('completed', null);
          continue;
        }

        if (!cursor.source_id) {
          if (!withComments) return await finish('completed', null);
          const next = await rpc<Record<string, any> | null>('next_comment_source', job);
          if (!next) return await finish('completed', null);
          cursor = next;
          if (cursor.comment_count === 0) {
            await closeVideo('complete', null);
            continue;
          }
        }

        const threads: { id: string; page?: string }[] = cursor.threads ?? [];
        if (threads.length > 0) {
          const [thread, ...rest] = threads;
          const page = await yt.replies(thread.id, thread.page).catch((error) => {
            // The thread was deleted while we were reading: nothing left to fetch.
            if (error instanceof ApiError && error.code === 'not_found') return { comments: [], next: undefined };
            throw error;
          });
          cursor = { ...cursor, threads: page.next ? [{ id: thread.id, page: page.next }, ...rest] : rest };
          if (await store(page.comments)) return await finish('comment_limit', null);
        } else if (cursor.last) {
          await closeVideo('complete', null);
        } else {
          const page = await yt.commentThreads(cursor.video_id, cursor.page, Math.min(limit ?? 100, 100));
          cursor = { ...cursor, page: page.next, last: !page.next, threads: page.incomplete.map((id) => ({ id })) };
          if (await store(page.comments)) return await finish('comment_limit', null);
        }
        failuresInARow = 0;
      } catch (caught) {
        if (!(caught instanceof ApiError)) throw caught;
        const error = cursor.phase === 'comments' && cursor.source_id && ['not_found', 'forbidden'].includes(caught.code)
          ? await explainRefusal(yt, cursor.video_id, caught) : caught;
        if (STOPS_JOB.has(error.code)) return await finish(error.code, error.message);

        if (error.code === 'invalid_page' && (cursor.page || cursor.threads?.length)) {
          // Saved page tokens can expire between a stop and a resume: read this list again from its start.
          const { page: _page, last: _last, threads: _threads, ...start } = cursor;
          cursor = start;
          await rpc('save_run_progress', { ...job, p_cursor: cursor, p_units: yt.takeUnits() });
          continue;
        }
        if (cursor.phase === 'videos') {
          return await finish(error.code === 'not_found' ? 'channel_not_found' : error.code,
            error.code === 'not_found' ? "The channel's video list was not found. The channel may be closed." : error.message);
        }
        if (error.code === 'comments_disabled') await closeVideo('comments_disabled', error.message);
        else if (error.code === 'video_gone') await closeVideo('unavailable', error.message);
        else {
          await closeVideo('failed', error.message);
          failuresInARow++;
          if (failuresInARow >= 3) {
            return await finish(error.code, `${error.message} The sync stopped after three videos in a row failed; resume it later.`);
          }
        }
      }
    }
  } catch (error) {
    return await stopAfterError(rpc, run, error);
  }
}

/** A database refusal means the job was cancelled or taken over; anything else is recorded on the job. */
export async function stopAfterError(rpc: Rpc, run: Run, error: unknown): Promise<SliceResult> {
  if (error instanceof DbError && error.code === '55000') return 'done';
  console.error('worker error', run.kind, run.id, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
  await rpc('finish_ingestion_run', {
    p_run: run.id, p_lease: run.lease, p_code: 'internal_error', p_units: 0,
    p_error: 'Something went wrong while saving. Your data is safe; resume to try again.',
  }).catch(() => undefined);
  return 'done';
}
