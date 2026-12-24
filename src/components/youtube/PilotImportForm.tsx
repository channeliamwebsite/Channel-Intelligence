import React, { useState } from 'react';
import { parseVideoId, type SyncOptions } from '../../backend/youtube';

const MAX_COMMENTS = 100;
const MAX_DAYS = 31;
const INPUT = 'block mt-1 h-8 px-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500';
const PRIMARY = 'px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap';
const SECONDARY = 'px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 whitespace-nowrap';

/**
 * The restricted first import: one or two chosen videos, both dates, a comment limit,
 * and a summary to confirm. The database checks the same rules (migration 0018).
 */
export const PilotImportForm: React.FC<{
  busy: boolean; syncing: boolean; onStart: (options: SyncOptions) => Promise<boolean>;
}> = ({ busy, syncing, onStart }) => {
  const [videos, setVideos] = useState(['', '']);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [withComments, setWithComments] = useState(false);
  const [limit, setLimit] = useState(String(MAX_COMMENTS));
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<(SyncOptions & { video_ids: string[] }) | null>(null);

  const check = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = videos.map((v) => v.trim()).filter(Boolean);
    const ids = typed.map(parseVideoId);
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    const max = Number(limit);
    const problem = typed.length === 0 ? 'Enter at least one video.'
      : ids.includes(null) ? `"${typed[ids.indexOf(null)]}" is not a YouTube video link or ID.`
      : !(days >= 1) ? 'Enter both dates, with the first one not after the second.'
      : days > MAX_DAYS ? `The dates can be at most ${MAX_DAYS} days apart.`
      : withComments && !(Number.isInteger(max) && max >= 1 && max <= MAX_COMMENTS) ? `Set a comment limit from 1 to ${MAX_COMMENTS}.`
      : null;
    setError(problem);
    if (problem) return;
    setReview({
      video_ids: [...new Set(ids as string[])], from, to, include_comments: withComments, ...(withComments ? { max_comments: max } : {}),
    });
  };

  if (review) {
    return (
      <div className="pt-4 border-t border-slate-100 text-xs text-slate-700 space-y-3" role="group" aria-label="Confirm import">
        <p className="font-medium text-slate-900">Start this import?</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>{review.video_ids.length === 1 ? 'One video' : 'Two videos'}:{' '}
            {review.video_ids.map((id, i) => (
              <React.Fragment key={id}>{i > 0 && ', '}
                <a href={`https://www.youtube.com/watch?v=${id}`} target="_blank" rel="noreferrer" className="font-mono text-blue-600 hover:underline">{id}</a>
              </React.Fragment>
            ))}. No other video is read.</li>
          <li>Published {review.from} to {review.to} (UTC). If a video is outside these dates, nothing is imported.</li>
          <li>{review.include_comments
            ? `At most ${review.max_comments} comments and replies in total, newest video first. Commenters are stored without names, pictures or links.`
            : 'Video details only, no comments.'}</li>
          <li>No AI classification, profiles or leads.</li>
        </ul>
        <div className="flex gap-2">
          <button type="button" disabled={busy || syncing} className={PRIMARY}
            onClick={() => void onStart(review).then((ok) => ok && setReview(null))}>{busy ? 'Starting…' : 'Start import'}</button>
          <button type="button" disabled={busy} className={SECONDARY} onClick={() => setReview(null)}>Back</button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={check} noValidate className="pt-4 border-t border-slate-100 text-xs space-y-3">
      <p className="text-slate-600">Pilot import: one or two videos of the connected channel. Importing the whole channel is switched off.</p>
      <div className="flex flex-wrap items-end gap-3">
        {videos.map((value, i) => (
          <label key={i} className="text-slate-600 flex-1 min-w-[220px]">{i === 0 ? 'Video link or ID' : 'Second video (optional)'}
            <input type="text" value={value} className={`${INPUT} w-full`}
              onChange={(e) => setVideos(videos.map((v, n) => (n === i ? e.target.value : v)))} />
          </label>
        ))}
        <label className="text-slate-600">Published from (UTC)
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={INPUT} />
        </label>
        <label className="text-slate-600">to
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={INPUT} />
        </label>
        <label className="inline-flex items-center gap-1.5 h-8 text-slate-700">
          <input type="checkbox" checked={withComments} onChange={(e) => setWithComments(e.target.checked)} /> Include comments
        </label>
        {withComments && (
          <label className="text-slate-600">Comment limit
            <input type="number" min={1} max={MAX_COMMENTS} value={limit} onChange={(e) => setLimit(e.target.value)} className={`${INPUT} w-24`} />
          </label>
        )}
        <button type="submit" disabled={busy || syncing} className={`${PRIMARY} ml-auto`}>{syncing ? 'Import in progress' : 'Review import'}</button>
      </div>
      {error && <p className="text-red-700" role="alert">{error}</p>}
    </form>
  );
};
