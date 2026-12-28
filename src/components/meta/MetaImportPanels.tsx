import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import { isActive } from '../../backend/youtube';
import { META_NAME, META_PROVIDERS, metaApi, useMetaOverview, type MetaPart, type MetaProvider } from '../../backend/meta';
import { useActionRunner } from '../../services/actions';
import { useLive } from '../../services/liveContext';
import { formatDateTime } from '../../utils/formatters';
import { useToast } from '../common/ToastProvider';
import { PRIMARY } from '../integrations/parts';
import { JobStatus, Metric } from '../youtube/SyncPanel';

const INPUT = 'block mt-1 h-8 px-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500';

const ImportPanel: React.FC<{ provider: MetaProvider; part: MetaPart }> = ({ provider, part: { state, job, totals } }) => {
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();
  const { notify } = useToast();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [posts, setPosts] = useState('1');
  const [withComments, setWithComments] = useState(false);
  const [limit, setLimit] = useState('100');
  const [error, setError] = useState<string | null>(null);

  const name = META_NAME[provider];
  const connected = Boolean(state?.config.page_id);
  const pilot = state?.pilot_mode ?? true;
  const runRight = pilot ? 'runPilotImport' : 'manageSources';
  const allowed = Boolean(state?.collection_enabled);
  const importing = isActive(job);
  if (!connected && totals.posts === 0 && !job) return null;

  // The database checks the same rules (start_meta_run in migration 0021).
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guard(runRight)) return;
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    const max = Number(limit);
    const problem = !pilot ? null
      : !(days >= 1) ? 'Enter both dates, with the first one not after the second.'
      : days > 31 ? 'The dates can be at most 31 days apart.'
      : withComments && !(Number.isInteger(max) && max >= 1 && max <= 100) ? 'Set a comment limit from 1 to 100.' : null;
    setError(problem);
    if (problem) return;
    const ok = await run('Import not started', () => metaApi.sync(provider, {
      from: from || undefined, to: to || undefined, include_comments: withComments,
      ...(pilot ? { max_posts: Number(posts), ...(withComments ? { max_comments: max } : {}) } : {}),
    }).then(() => true));
    if (ok) notify('Import started', 'You can leave this page. The import continues on the server.', 'success');
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4" aria-label={`${name} import`}>
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{name} import</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {connected ? <>{state!.account_label} · Last successful sync: {state!.last_synced_at ? formatDateTime(state!.last_synced_at) : 'never'}</> : 'No account connected.'}
        </p>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Metric label="Posts Imported" value={totals.posts} note={provider === 'instagram' ? 'Posts and Reels' : 'Posts of the Page'} />
        <Metric label="Comments Imported" value={totals.comments} note="Comments and replies" />
        <Metric label="Replies" value={totals.replies} note="Part of the comments" />
        <Metric label="Failed" value={totals.failed_posts} alert note="Posts" />
      </div>

      {connected && (!allowed ? (
        <p className="pt-4 border-t border-slate-100 text-xs text-slate-600">Importing from {name} is switched off until the privacy and legal approval.</p>
      ) : !can(runRight) ? (
        <p className="pt-4 border-t border-slate-100 text-xs text-slate-600">{pilot ? 'Imports are limited during the pilot. Only the workspace owner can start one.' : 'Your role cannot start imports.'}</p>
      ) : (
        <form onSubmit={start} noValidate className="pt-4 border-t border-slate-100 text-xs space-y-3">
          {pilot && <p className="text-slate-600">Pilot import: the newest one or two posts between two dates. Commenters are stored without names, pictures or links. No AI classification, profiles or leads.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-slate-600">Published from (UTC)
              <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={INPUT} />
            </label>
            <label className="text-slate-600">to
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={INPUT} />
            </label>
            {pilot && (
              <label className="text-slate-600">Posts
                <select value={posts} onChange={(e) => setPosts(e.target.value)} className={INPUT}><option value="1">1</option><option value="2">2</option></select>
              </label>
            )}
            <label className="inline-flex items-center gap-1.5 h-8 text-slate-700">
              <input type="checkbox" checked={withComments} onChange={(e) => setWithComments(e.target.checked)} /> Include comments
            </label>
            {pilot && withComments && (
              <label className="text-slate-600">Comment limit
                <input type="number" min={1} max={100} value={limit} onChange={(e) => setLimit(e.target.value)} className={`${INPUT} w-24`} />
              </label>
            )}
            <button type="submit" disabled={pending || importing} className={`${PRIMARY} sm:ml-auto`}>{importing ? 'Import in progress' : 'Start import'}</button>
          </div>
          {error && <p role="alert" className="text-red-700">{error}</p>}
        </form>
      ))}

      {job && (
        <div className="pt-4 border-t border-slate-100">
          <JobStatus job={job} canCancel={can('manageSources')} canResume={allowed && can(runRight)} pending={pending}
            onCancel={() => guard('manageSources') && void run('Not cancelled', () => metaApi.cancel(job).then(() => true))}
            onResume={() => guard(runRight) && void run('Not resumed', () => metaApi.resume(provider, job).then(() => true))} />
        </div>
      )}
      {totals.needs_refresh > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          {totals.needs_refresh.toLocaleString()} comments were last checked more than 25 days ago. They are deleted automatically after 28 days. Import the same dates again to keep them.
        </p>
      )}
    </section>
  );
};

/** Facebook and Instagram imports on the Sources page. Shown once an account is connected or something was imported. */
const MetaImportPanels: React.FC = () => {
  const live = useLive();
  const { data } = useMetaOverview(live?.workspaceId ?? 'none');   // a loading problem is reported on the Integrations page
  return data ? <>{META_PROVIDERS.map((p) => <ImportPanel key={p} provider={p} part={data[p]} />)}</> : null;
};

export default MetaImportPanels;
