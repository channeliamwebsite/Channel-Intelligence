/** Building blocks shared by the connection cards (live mode). */
import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { fetchJobs, isActive, type IntegrationState, type JobRow } from '../../backend/youtube';
import { toAppError } from '../../backend/errors';
import { useLive } from '../../services/liveContext';
import { formatDateTime } from '../../utils/formatters';
import { IntegrationStatusLabel } from '../common/StatusText';

export const PRIMARY = 'px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap';
export const SECONDARY = 'px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 transition-colors whitespace-nowrap';

export const Card: React.FC<{
  icon: React.ReactNode; name: string; category: string; state: Pick<IntegrationState, 'status' | 'last_error'> | null; description: string; children: React.ReactNode;
}> = ({ icon, name, category, state, description, children }) => (
  <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4">
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <div className="h-8 w-8 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">{icon}</div>
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{name}</h2>
          <div className="text-[11px] text-slate-500">{category}</div>
        </div>
      </div>
      <IntegrationStatusLabel status={state?.status ?? 'Not Configured'} />
    </div>
    <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
    {state?.last_error && (
      <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        {state.last_error}
      </div>
    )}
    {children}
  </section>
);

export const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-baseline justify-between gap-3 text-xs">
    <dt className="text-slate-500 shrink-0">{label}</dt>
    <dd className="text-slate-800 font-medium text-right break-all">{children}</dd>
  </div>
);

export const when = (value: string | null | undefined, never = 'Never') => (value ? formatDateTime(value) : never);

const result = (job: JobRow) =>
  isActive(job) ? 'In progress'
  : job.outcome_code === 'cancelled' ? 'Cancelled'
  : job.status === 'failed' ? `Failed. ${job.error ?? ''}`
  : job.kind === 'comment_classification' ? `${job.items_inserted.toLocaleString()} classified`
  : `${job.videos_found.toLocaleString()} ${job.kind === 'youtube_sync' ? 'videos' : 'posts'}, ${job.items_inserted.toLocaleString()} new comments`;

/** The last five jobs. Loaded only when opened. */
export const SyncHistory: React.FC<{ kind: JobRow['kind'] }> = ({ kind }) => {
  const live = useLive();
  const [open, setOpen] = useState(false);
  // The key starts like the overview of the platform, so both are reloaded together.
  const area = kind === 'facebook_sync' || kind === 'instagram_sync' ? 'meta-overview' : 'youtube-overview';
  const { data, error } = useQuery({
    queryKey: ['ws', live?.workspaceId ?? 'none', area, 'history', kind], queryFn: () => fetchJobs(kind, 5), enabled: open,
  });
  return (
    <details className="pt-3 border-t border-slate-100 text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium text-slate-700">Sync history</summary>
      {error ? <p className="mt-2 text-slate-600" role="alert">The history could not be loaded: {toAppError(error).message}</p>
        : !data ? <p className="mt-2 text-slate-500">Loading…</p>
        : data.length === 0 ? <p className="mt-2 text-slate-500">Nothing has run yet.</p>
        : (
          <ul className="mt-2 space-y-1.5">
            {data.map((job) => (
              <li key={job.id} className="flex flex-col sm:flex-row sm:justify-between gap-x-3 text-slate-700">
                <span className="text-slate-500 shrink-0">{formatDateTime(job.created_at)}</span>
                <span className="sm:text-right break-words min-w-0">{result(job)}</span>
              </li>
            ))}
          </ul>
        )}
    </details>
  );
};
