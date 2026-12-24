import React, { useState } from 'react';
import { AlertTriangle, Clock, Cpu, Globe, Loader2 } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import { useYouTubeOverview, youtubeApi, type IntegrationState } from '../../backend/youtube';
import { toAppError } from '../../backend/errors';
import { useActionRunner } from '../../services/actions';
import { useLive } from '../../services/liveContext';
import { formatDateTime } from '../../utils/formatters';
import { IntegrationStatusLabel } from '../common/StatusText';
import { useToast } from '../common/ToastProvider';

const PRIMARY = 'px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap';
const SECONDARY = 'px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 transition-colors whitespace-nowrap';

const Card: React.FC<{
  icon: React.ReactNode; name: string; category: string; state: IntegrationState | null; description: string; children: React.ReactNode;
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

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-baseline justify-between gap-3 text-xs">
    <dt className="text-slate-500 shrink-0">{label}</dt>
    <dd className="text-slate-800 font-medium text-right break-all">{children}</dd>
  </div>
);

const when = (value: string | null | undefined, never = 'Never') => (value ? formatDateTime(value) : never);

/** YouTube and Gemini connections (live mode). API keys are server secrets and are never entered here. */
const ConnectionCards: React.FC = () => {
  const live = useLive();
  const { data, error, refetch } = useYouTubeOverview(live?.workspaceId ?? 'none');
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();
  const { notify } = useToast();
  const [channel, setChannel] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-5 text-xs text-slate-600 lg:col-span-2" role="alert">
        YouTube and Gemini status could not be loaded: {toAppError(error).message}{' '}
        <button type="button" className="font-medium text-blue-600 hover:underline" onClick={() => void refetch()}>Try again</button>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-5 text-xs text-slate-500 flex items-center gap-2 lg:col-span-2" role="status">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading connection status…
      </section>
    );
  }

  const yt = data.youtube;
  const channelId = yt?.config.channel_id;
  const admin = can('manageSettings');
  const showForm = !channelId || editing;
  const pacificToday = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const unitsToday = yt?.quota_day === pacificToday ? yt.quota_units_used : 0;

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guard('manageSettings')) return;
    const res = await run('Channel not connected', () => youtubeApi.connect(channel));
    if (!res) return;
    notify('YouTube channel connected', `${res.channel.title} is ready to import.`, 'success');
    setChannel('');
    setEditing(false);
  };
  const test = async () => {
    if (!guard('manageSettings') || !channelId) return;
    const res = await run('Connection test failed', () => youtubeApi.test(channelId));
    if (res) notify('Connection works', `YouTube answered for ${res.channel.title}.`, 'success');
  };
  const disconnect = async () => {
    if (!guard('manageSettings')) return;
    setConfirming(false);
    const ok = await run('Not disconnected', () => youtubeApi.disconnect().then(() => true));
    if (ok) notify('YouTube disconnected', 'Imported videos and comments were kept.', 'info');
  };
  const testGemini = async () => {
    if (!guard('manageSettings')) return;
    const res = await run('Gemini test failed', () => youtubeApi.testGemini());
    if (res) notify('Gemini works', `Model ${res.model} is available.`, 'success');
  };

  return (
    <>
      <Card
        icon={<Globe className="h-4 w-4 text-slate-500" />} name="YouTube Data API" category="Social Ingestion" state={yt}
        description="Imports public videos, comments and replies from one YouTube channel. Uses an API key stored on the server."
      >
        {channelId && (
          <dl className="space-y-1.5 pt-3 border-t border-slate-100">
            <Fact label="Channel">{yt.account_label ?? 'Name expired. Press Test Connection'}</Fact>
            <Fact label="Channel ID"><span className="font-mono text-[11px]">{channelId}</span></Fact>
            <Fact label="Last successful sync">{when(yt.last_synced_at)}</Fact>
            <Fact label="Last tested">{when(yt.last_tested_at)}</Fact>
            <Fact label="API units used today">
              <span className="tabular-nums">{unitsToday.toLocaleString()} of {(yt.config.daily_quota_budget ?? 8000).toLocaleString()}</span>
            </Fact>
          </dl>
        )}
        {showForm && (
          <form onSubmit={connect} className="space-y-2 pt-3 border-t border-slate-100 text-xs">
            {!channelId && yt?.status_detail && <p className="text-slate-600">{yt.status_detail}</p>}
            <label htmlFor="yt-channel" className="block font-medium text-slate-700">Channel ID or @handle</label>
            <div className="flex flex-wrap gap-2">
              <input
                id="yt-channel" type="text" required value={channel} disabled={!admin} onChange={(e) => setChannel(e.target.value)}
                placeholder="UC… or @channel"
                className="flex-1 min-w-[180px] px-3 py-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50"
              />
              <button type="submit" disabled={pending || !admin} className={PRIMARY}>{pending ? 'Checking…' : 'Connect'}</button>
              {editing && <button type="button" onClick={() => setEditing(false)} className={SECONDARY}>Cancel</button>}
            </div>
            <p className="text-[11px] text-slate-500">
              {admin ? 'The API key is not entered here. It is a server secret named YOUTUBE_API_KEY.' : 'Only owners and admins can connect a channel.'}
            </p>
          </form>
        )}
        {channelId && !showForm && admin && (
          confirming ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <span>Disconnect this channel? A running sync stops. Imported data is kept.</span>
              <button type="button" disabled={pending} onClick={disconnect} className="px-3.5 py-2 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700">Disconnect</button>
              <button type="button" onClick={() => setConfirming(false)} className={SECONDARY}>Keep</button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={pending} onClick={test} className={SECONDARY}>Test Connection</button>
              <button type="button" disabled={pending} onClick={() => setEditing(true)} className={SECONDARY}>Change Channel</button>
              <button type="button" disabled={pending} onClick={() => setConfirming(true)} className={SECONDARY}>Disconnect</button>
            </div>
          )
        )}
      </Card>

      <Card
        icon={<Cpu className="h-4 w-4 text-slate-500" />} name="Gemini API" category="AI Intelligence" state={data.gemini}
        description="Suggests a category, sentiment and business relevance for imported comments. Results are AI suggestions, kept apart from the original comments."
      >
        <dl className="space-y-1.5 pt-3 border-t border-slate-100">
          <Fact label="Configuration">{data.gemini?.status_detail ?? 'Not tested yet'}</Fact>
          <Fact label="Last classification">{when(data.gemini?.last_synced_at)}</Fact>
          <Fact label="Last tested">{when(data.gemini?.last_tested_at)}</Fact>
        </dl>
        {admin && (
          <div><button type="button" disabled={pending} onClick={testGemini} className={SECONDARY}>Test Connection</button></div>
        )}
        <p className="text-[11px] text-slate-500 inline-flex items-center gap-1">
          <Clock className="h-3 w-3" /> Runs only when someone starts it. The key is a server secret named GEMINI_API_KEY.
        </p>
      </Card>
    </>
  );
};

export default ConnectionCards;
