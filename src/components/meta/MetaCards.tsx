import React, { useEffect, useState } from 'react';
import { Globe, Loader2 } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePermissions } from '../../auth/usePermissions';
import { toAppError } from '../../backend/errors';
import { refresh } from '../../backend/api';
import { IMPORTED } from '../../backend/youtube';
import { META_NAME, META_PROVIDERS, metaApi, readLoginAnswer, useMetaOverview, type MetaPage, type MetaPart, type MetaProvider } from '../../backend/meta';
import { useActionRunner } from '../../services/actions';
import { useLive } from '../../services/liveContext';
import { useToast } from '../common/ToastProvider';
import { Card, Fact, PRIMARY, SECONDARY, SyncHistory, when } from '../integrations/parts';

const DANGER = 'px-3.5 py-2 rounded-md border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-xs font-medium text-red-700';
const DESCRIPTION: Record<MetaProvider, string> = {
  facebook: 'Imports posts, comments and replies of one Facebook Page that you manage. Personal profiles and other Pages are never read.',
  instagram: 'Imports posts, Reels, comments and replies of one Instagram Business or Creator account that is linked to a Facebook Page you manage.',
};

/** Meta's code works once, so it must not be sent twice even if React runs an effect again. */
const usedStates = new Set<string>();

const MetaCard: React.FC<{ provider: MetaProvider; part: MetaPart; pages: MetaPage[] | null; finishing: boolean; onPagesDone: () => void }> = ({
  provider, part: { state, totals }, pages, finishing, onPagesDone,
}) => {
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();
  const { notify } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [deleteData, setDeleteData] = useState(false);
  const name = META_NAME[provider];
  const connected = Boolean(state?.config.page_id);
  const busy = pending || finishing;
  const pacificToday = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const requests = state?.quota_day === pacificToday ? state.quota_units_used : 0;

  const connect = async () => {
    if (!guard('connectMeta')) return;
    const res = await run(`${name} sign-in not started`, () => metaApi.begin(provider));
    if (res) window.location.assign(res.url);
  };
  const select = async (page: MetaPage) => {
    if (!guard('connectMeta')) return;
    const res = await run('Account not connected', () => metaApi.select(provider, page.id));
    if (!res) return;
    onPagesDone();
    notify(`${name} connected`, res.webhooks_wanted && !res.webhooks
      ? `${res.account.title} is connected, but Meta did not accept the live updates. Imports still work.` : `${res.account.title} is connected.`, 'success');
  };
  const test = async () => {
    if (!guard('manageSettings')) return;
    const res = await run('Connection test failed', () => metaApi.test(provider));
    if (res) notify('Connection works', `Meta answered for ${res.account.title}.`, 'success');
  };
  const disconnect = async () => {
    if (!guard('manageSettings')) return;
    const ok = await run('Not disconnected', () => metaApi.disconnect(provider, deleteData).then(() => true));
    if (!ok) return;
    setConfirming(false);
    if (deleteData) void refresh(...IMPORTED).catch(() => undefined);
    notify(`${name} disconnected`, deleteData ? 'The access token and all imported data were deleted.' : 'The access token was deleted. Imported data was kept.', 'info');
  };

  return (
    <Card icon={<Globe className="h-4 w-4 text-slate-500" />} name={`${name} Graph API`} category="Social Ingestion" state={state} description={DESCRIPTION[provider]}>
      {connected && state && (
        <dl className="space-y-1.5 pt-3 border-t border-slate-100">
          <Fact label={provider === 'facebook' ? 'Page' : 'Account'}>{state.account_label ?? 'Unknown'}</Fact>
          {provider === 'instagram' && <Fact label="Linked Facebook Page">{state.config.page_name ?? state.config.page_id}</Fact>}
          <Fact label="Last successful sync">{when(state.last_synced_at)}</Fact>
          <Fact label="Last tested">{when(state.last_tested_at)}</Fact>
          <Fact label="API requests today"><span className="tabular-nums">{requests.toLocaleString()} of {(state.config.daily_quota_budget ?? 8000).toLocaleString()}</span></Fact>
          {state.token_expires_at && <Fact label="Reconnect before">{when(state.token_expires_at)}</Fact>}
          <Fact label="Live updates">{state.config.webhooks ? 'Subscribed' : 'Off'}</Fact>
        </dl>
      )}
      {state && !state.collection_enabled && (
        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Importing from {name} is switched off until the privacy and legal approval. Connecting does not import anything.
        </p>
      )}

      {finishing && <p className="flex items-center gap-2 text-xs text-slate-600" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Finishing the sign-in…</p>}

      {pages ? (
        <div className="space-y-2 pt-3 border-t border-slate-100 text-xs" role="group" aria-label="Choose an account">
          <p className="font-medium text-slate-900">{provider === 'facebook' ? 'Choose the Page to connect' : 'Choose the Instagram account to connect'}</p>
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md max-h-72 overflow-y-auto">
            {pages.map((page) => (
              <li key={page.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 break-words">{provider === 'instagram' && page.instagram ? `@${page.instagram}` : page.name}</div>
                  <div className="text-slate-500 break-words">{page.obstacle ?? (provider === 'instagram' ? `Page: ${page.name}` : `Page ID ${page.id}`)}</div>
                </div>
                {!page.obstacle && <button type="button" disabled={busy} onClick={() => void select(page)} className={PRIMARY}
                  aria-label={`Use ${provider === 'instagram' ? `@${page.instagram}` : page.name}`}>Use this one</button>}
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} onClick={onPagesDone} className={SECONDARY}>Cancel</button>
        </div>
      ) : confirming ? (
        <div className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-700">
          <p>Disconnect {state?.account_label ?? 'this account'}? A running import stops and the access token is deleted.</p>
          <label className="flex items-start gap-1.5">
            <input type="checkbox" className="mt-0.5" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} />
            <span>Also delete everything imported from it ({totals.posts.toLocaleString()} posts, {totals.comments.toLocaleString()} comments). This cannot be undone.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={disconnect} className={DANGER}>{deleteData ? 'Disconnect and delete' : 'Disconnect'}</button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={SECONDARY}>Keep</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!connected && <button type="button" disabled={busy || !can('connectMeta')} onClick={connect} className={PRIMARY}>{pending ? 'Opening Meta…' : 'Connect'}</button>}
          {connected && can('manageSettings') && <button type="button" disabled={busy} onClick={test} className={SECONDARY}>Test Connection</button>}
          {connected && can('connectMeta') && (
            <button type="button" disabled={busy} onClick={connect} className={state?.status === 'Connected' ? SECONDARY : PRIMARY}>Reconnect</button>
          )}
          {connected && can('manageSettings') && (
            <button type="button" disabled={busy} onClick={() => { setDeleteData(false); setConfirming(true); }} className={SECONDARY}>Disconnect</button>
          )}
        </div>
      )}
      {!connected && !pages && (
        <p className="text-[11px] text-slate-500">
          {can('connectMeta') ? 'You sign in at Meta. Your password is never seen here, and only the access of the chosen Page is kept, encrypted on the server.' : 'Only the workspace owner can connect an account.'}
        </p>
      )}
      <SyncHistory kind={`${provider}_sync`} />
    </Card>
  );
};

/** Facebook and Instagram connections (live mode), including the return from Meta's sign-in page. */
const MetaCards: React.FC = () => {
  const live = useLive();
  const workspaceId = live?.workspaceId;
  const { data, error, refetch } = useMetaOverview(workspaceId ?? 'none');
  const { run } = useActionRunner();
  const { notify } = useToast();
  const { search } = useLocation();
  const navigate = useNavigate();
  const [finishing, setFinishing] = useState<MetaProvider | null>(null);
  const [choice, setChoice] = useState<{ provider: MetaProvider; pages: MetaPage[] } | null>(null);

  useEffect(() => {
    const answer = readLoginAnswer(search);
    if (!answer || !workspaceId || usedStates.has(answer.state)) return;
    usedStates.add(answer.state);
    navigate('/integrations', { replace: true });   // the code must not stay in the address or the history
    if (!answer.code) {
      notify('Not connected', 'The sign-in at Meta was cancelled.', 'info');
      return;
    }
    setFinishing(answer.provider);
    void run('Not connected', () => metaApi.complete(answer)).then((res) => {
      setFinishing(null);
      if (res) setChoice({ provider: answer.provider, pages: res.pages });
    });
  }, [search, workspaceId, navigate, notify, run]);

  if (error || !data) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-5 text-xs text-slate-600 lg:col-span-2" role={error ? 'alert' : 'status'}>
        {error ? <>Facebook and Instagram status could not be loaded: {toAppError(error).message}{' '}
          <button type="button" className="font-medium text-blue-600 hover:underline" onClick={() => void refetch()}>Try again</button></> : 'Loading Facebook and Instagram status…'}
      </section>
    );
  }
  return (
    <>
      {META_PROVIDERS.map((p) => (
        <MetaCard key={p} provider={p} part={data[p]} finishing={finishing === p} pages={choice?.provider === p ? choice.pages : null} onPagesDone={() => setChoice(null)} />
      ))}
    </>
  );
};

export default MetaCards;
