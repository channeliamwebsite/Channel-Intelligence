import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Sparkles, XCircle } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import { toAppError } from '../../backend/errors';
import { isActive, isStalled, useYouTubeOverview, youtubeApi, type JobRow, type SyncOptions } from '../../backend/youtube';
import { useActionRunner } from '../../services/actions';
import { useLive } from '../../services/liveContext';
import { formatDateTime } from '../../utils/formatters';
import { useToast } from '../common/ToastProvider';
import { PilotImportForm } from './PilotImportForm';

const SMALL = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 whitespace-nowrap';
const MAX_PER_RUN = 500;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const Metric: React.FC<{ label: string; value: number; note: string; alert?: boolean }> = ({ label, value, note, alert }) => (
  <div>
    <div className="text-xs font-medium text-slate-500">{label}</div>
    <div className={`text-xl font-semibold tabular-nums mt-0.5 ${alert && value > 0 ? 'text-red-700' : 'text-slate-900'}`}>{value.toLocaleString()}</div>
    <div className="text-[11px] text-slate-500 mt-0.5">{note}</div>
  </div>
);

/** What the job is doing or how it ended, with Cancel / Resume. */
export const JobStatus: React.FC<{ job: JobRow; canCancel: boolean; canResume: boolean; pending: boolean; onCancel: () => void; onResume: () => void }> = ({
  job, canCancel, canResume, pending, onCancel, onResume,
}) => {
  const sync = job.kind !== 'comment_classification';
  const item = job.kind === 'youtube_sync' ? 'video' : 'post';
  const stalled = isStalled(job);
  const active = isActive(job) && !stalled;
  const done = sync ? job.videos_processed : job.items_fetched;
  const total = job.items_total;
  const listing = sync && total === null;
  const text = stalled ? 'The job stopped unexpectedly. Resume to continue where it left off.'
    : job.status === 'queued' && done === 0 && job.videos_found === 0 ? 'Starting…'
    : active && listing ? `Finding ${item}s: ${job.videos_found.toLocaleString()} so far`
    : active && sync ? `Reading comments: ${item} ${Math.min(done + 1, total ?? 0).toLocaleString()} of ${(total ?? 0).toLocaleString()} · ${job.items_inserted.toLocaleString()} new comments`
    : active ? `Classifying: ${done.toLocaleString()} of ${(total ?? 0).toLocaleString()} comments`
    : job.status === 'failed' ? job.error ?? 'The job failed.'
    : job.outcome_code === 'comment_limit' ? `Finished at the comment limit: ${count(job.videos_found, item)} checked, ${count(job.items_inserted, 'new comment')}`
    : sync ? `Finished: ${count(job.videos_found, item)} checked, ${count(job.items_inserted, 'new comment')}`
    : `Finished: ${count(job.items_inserted, 'comment')} classified`;
  const failedNote = !active && job.items_failed > 0 ? ` · ${count(job.items_failed, sync ? item : 'comment')} failed` : '';

  return (
    <div className="space-y-2" role="status">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-start gap-1.5 text-slate-700 min-w-0">
          {active ? <Loader2 className="h-3.5 w-3.5 mt-0.5 shrink-0 animate-spin text-blue-600" />
            : job.status === 'succeeded' ? <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-700" />
            : stalled ? <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-700" />
            : <XCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-red-700" />}
          <span><strong className="font-medium text-slate-900">{sync ? 'Sync' : 'AI classification'}:</strong> {text}{failedNote}
            {job.finished_at && <span className="text-slate-400"> · {formatDateTime(job.finished_at)}</span>}</span>
        </span>
        {canCancel && (
          <span className="flex gap-1.5">
            {canResume && (stalled || (job.status === 'failed' && job.outcome_code !== 'cancelled')) && (
              <button type="button" disabled={pending} onClick={onResume} className={SMALL}>Resume</button>
            )}
            {isActive(job) && <button type="button" disabled={pending} onClick={onCancel} className={SMALL}>Cancel</button>}
          </span>
        )}
      </div>
      {active && (
        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden" role="progressbar" aria-label={sync ? 'Sync progress' : 'Classification progress'}
          aria-valuemin={0} aria-valuemax={total ?? undefined} aria-valuenow={listing ? undefined : done}>
          <div className={`h-full bg-blue-600 rounded-full transition-all ${listing ? 'w-1/4 animate-pulse' : ''}`}
            style={listing ? undefined : { width: `${total ? Math.min(100, (done / total) * 100) : 100}%` }} />
        </div>
      )}
    </div>
  );
};

/** YouTube import controls and totals on the Sources page (live mode). */
const SyncPanel: React.FC = () => {
  const live = useLive();
  const { data, error, refetch } = useYouTubeOverview(live?.workspaceId ?? 'none');
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();
  const { notify } = useToast();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [withComments, setWithComments] = useState(false);
  const [fullRefresh, setFullRefresh] = useState(false);

  if (error || !data) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-600" role={error ? 'alert' : 'status'}>
        {error ? <>YouTube import status could not be loaded: {toAppError(error).message}{' '}
          <button type="button" className="font-medium text-blue-600 hover:underline" onClick={() => void refetch()}>Try again</button></> : 'Loading YouTube import status…'}
      </section>
    );
  }

  const { youtube, sync, classification, totals } = data;
  const connected = Boolean(youtube?.config.channel_id);
  // A missing setting counts as pilot mode, as in the database.
  const pilot = youtube?.pilot_mode ?? true;
  const runRight = pilot ? 'runPilotImport' : 'manageSources';
  const canRun = can(runRight);
  const syncing = isActive(sync);
  const classifying = isActive(classification);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guard('manageSources')) return;
    const ok = await run('Sync not started', () =>
      youtubeApi.sync({ from: from || undefined, to: to || undefined, include_comments: withComments, full_refresh: fullRefresh }).then(() => true));
    if (ok) notify('Sync started', 'You can leave this page. The import continues on the server.', 'success');
  };
  const classify = async (retry: boolean) => {
    if (!guard('manageSources')) return;
    const ok = await run('Classification not started', () => youtubeApi.classify({ max_items: MAX_PER_RUN, retry_failed: retry }).then(() => true));
    if (ok) notify('AI classification started', 'Results are suggestions. No lead is created or approved automatically.', 'success');
  };
  const startPilot = async (options: SyncOptions) => {
    if (!guard('runPilotImport')) return false;
    const ok = await run('Import not started', () => youtubeApi.sync(options).then(() => true));
    if (ok) notify('Import started', 'You can leave this page. The import continues on the server.', 'success');
    return Boolean(ok);
  };
  const cancel = (job: JobRow) => guard('manageSources') && void run('Not cancelled', () => youtubeApi.cancel(job).then(() => true));
  const resume = (job: JobRow) => guard(runRight) && void run('Not resumed', () => youtubeApi.resume(job).then(() => true));

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4" aria-label="YouTube import">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">YouTube import</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {connected
              ? <>{youtube!.account_label ?? 'Connected channel'} · Last successful sync: {youtube!.last_synced_at ? formatDateTime(youtube!.last_synced_at) : 'never'}</>
              : <>No channel connected. <Link to="/integrations" className="font-medium text-blue-600 hover:underline">Connect a channel</Link> to import videos and comments.</>}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Metric label="Videos Imported" value={totals.videos} note={`${totals.comments_disabled} with comments off · ${totals.unavailable_videos} unavailable`} />
        <Metric label="Comments Imported" value={totals.comments} note="Comments and replies" />
        <Metric label="Pending AI Processing" value={totals.pending} note={pilot ? 'AI classification is off' : 'Waiting for classification'} />
        <Metric label="Failed" value={totals.failed_videos + totals.classification_failed} alert
          note={`${count(totals.failed_videos, 'video')} · ${count(totals.classification_failed, 'classification')}`} />
      </div>

      {connected && pilot && (canRun
        ? <PilotImportForm busy={pending} syncing={syncing} onStart={startPilot} />
        : <p className="pt-4 border-t border-slate-100 text-xs text-slate-600">Imports are limited during the pilot. Only the workspace owner can start one.</p>)}

      {connected && !pilot && canRun && (
        <form onSubmit={start} className="flex flex-wrap items-end gap-3 pt-4 border-t border-slate-100 text-xs">
          <label className="text-slate-600">Published from
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="block mt-1 h-8 px-2 border border-slate-200 rounded-md text-slate-900" />
          </label>
          <label className="text-slate-600">to
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="block mt-1 h-8 px-2 border border-slate-200 rounded-md text-slate-900" />
          </label>
          <label className="inline-flex items-center gap-1.5 h-8 text-slate-700">
            <input type="checkbox" checked={withComments} onChange={(e) => setWithComments(e.target.checked)} /> Include comments
          </label>
          <label className="inline-flex items-center gap-1.5 h-8 text-slate-700" title="Also re-read videos whose comment count has not changed. Uses more quota.">
            <input type="checkbox" checked={fullRefresh} disabled={!withComments} onChange={(e) => setFullRefresh(e.target.checked)} /> Re-read all comments
          </label>
          <button type="submit" disabled={pending || syncing}
            className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap">
            <RefreshCw className="h-3.5 w-3.5" /> {syncing ? 'Sync in progress' : 'Sync Now'}
          </button>
        </form>
      )}

      {!pilot && canRun && (totals.pending > 0 || totals.classification_failed > 0) && !classifying && (
        <div className="flex flex-wrap items-center gap-2">
          {totals.pending > 0 && (
            <button type="button" disabled={pending} onClick={() => void classify(false)} className={SMALL}>
              <Sparkles className="h-3.5 w-3.5" /> Classify {Math.min(totals.pending, MAX_PER_RUN).toLocaleString()} comments with AI
            </button>
          )}
          {totals.classification_failed > 0 && (
            <button type="button" disabled={pending} onClick={() => void classify(true)} className={SMALL}>
              Retry {totals.classification_failed.toLocaleString()} failed
            </button>
          )}
        </div>
      )}

      {(sync || classification) && (
        <div className="space-y-3 pt-4 border-t border-slate-100">
          {[sync, classification].map((job) => job && (
            <JobStatus key={job.id} job={job} canCancel={can('manageSources')} canResume={canRun} pending={pending} onCancel={() => cancel(job)} onResume={() => resume(job)} />
          ))}
        </div>
      )}

      {totals.needs_refresh > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          {totals.needs_refresh.toLocaleString()} comments were last checked more than 25 days ago. They are deleted automatically after 28 days, because YouTube does not allow older copies. {pilot ? 'Import the same videos again to keep them.' : 'Run a sync without dates to keep them.'}
        </p>
      )}
    </section>
  );
};

export default SyncPanel;
