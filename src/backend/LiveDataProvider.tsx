import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { QueryClientProvider, useQueries } from '@tanstack/react-query';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import type { WorkspaceMemberRow } from '../auth/backend';
import { authMode } from '../lib/runtimeConfig';
import { getSupabase, isSupabaseConfigured } from '../lib/supabase';
import { createEmptyState, demoRepository } from '../services/demoRepository';
import { LiveContext, type LiveContextValue } from '../services/liveContext';
import { AUTH_EXPIRED_EVENT } from '../services/actions';
import { DOMAINS, fetchers, keys, RECENT_ROWS, setActiveWorkspace, type Domain } from './api';
import { assembleState } from './assemble';
import { isAuthError, toAppError } from './errors';
import { queryClient } from './queryClient';
import { EmptyState } from '../components/common/TablePrimitives';

const Panel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="bg-white border border-slate-200 rounded-lg" role="alert">{children}</div>
);

/** Live mode needs real authentication and a configured project; never fall back to demo data. */
const ConfigurationError: React.FC<{ reason: string }> = ({ reason }) => (
  <Panel>
    <EmptyState title="Live data is not available" description={reason} />
  </Panel>
);

/**
 * Loads the active workspace from Supabase with TanStack Query (one query per
 * domain, cached and invalidated per domain), assembles it into the store the
 * pages read, and shows loading / error states. Unmounting (sign-out) or
 * switching workspace clears all cached workspace data.
 */
const LiveDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (!isSupabaseConfigured) {
    return <ConfigurationError reason="VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are not set for this build." />;
  }
  if (authMode !== 'supabase') {
    return (
      <ConfigurationError reason="VITE_DATA_SOURCE=supabase requires VITE_AUTH_MODE=supabase: workspace data is only shown to signed-in members." />
    );
  }
  // The query client is provided only in live mode; demo mode never loads it.
  return (
    <QueryClientProvider client={queryClient}>
      <LiveWorkspace>{children}</LiveWorkspace>
    </QueryClientProvider>
  );
};

const LiveWorkspace: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { activeWorkspace, user, signOut } = useAuth();
  const workspaceId = activeWorkspace?.workspace_id ?? null;

  // Scope every read and write to this workspace (RLS enforces it again in the database).
  setActiveWorkspace(workspaceId);

  const results = useQueries({
    queries: DOMAINS.map((d) => ({
      queryKey: keys.domain(workspaceId ?? 'none', d),
      queryFn: fetchers[d],
      enabled: Boolean(workspaceId && user),
    })),
  });

  const allLoaded = results.every((r) => r.isSuccess);
  const firstError = results.find((r) => r.isError)?.error ?? null;
  const isRefreshing = results.some((r) => r.isFetching);
  const stamp = results.map((r) => r.dataUpdatedAt).join(',');

  const state = useMemo(() => {
    if (!allLoaded) return null;
    const data = Object.fromEntries(DOMAINS.map((d, i) => [d, results[i].data])) as Record<Domain, unknown>;
    return assembleState(data);
    // `stamp` changes exactly when any query has new data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allLoaded, stamp]);

  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (!state) return;
    demoRepository.replaceState(state);
    setReady(true);
  }, [state]);

  // Workspace switch or sign-out: drop everything cached for the previous scope.
  const previous = useRef<string | null>(workspaceId);
  useEffect(() => {
    if (previous.current && previous.current !== workspaceId) {
      queryClient.removeQueries({ queryKey: keys.all(previous.current) });
      demoRepository.replaceState(createEmptyState());
      setReady(false);
    }
    previous.current = workspaceId;
  }, [workspaceId]);
  useEffect(
    () => () => {
      queryClient.clear();
      demoRepository.replaceState(createEmptyState());
      setActiveWorkspace(null);
    },
    [],
  );

  // Session expiry: try one refresh; if that fails, sign out (the route guard then
  // sends the user to the login page). Cached data is cleared on unmount.
  // Failed writes report expiry through AUTH_EXPIRED_EVENT (services/actions.ts).
  const handlingAuth = useRef(false);
  const recoverSession = React.useCallback(() => {
    if (handlingAuth.current) return;
    handlingAuth.current = true;
    getSupabase().auth.refreshSession().then(({ error }) => {
      if (error) void signOut();
      else void queryClient.invalidateQueries({ queryKey: keys.all(workspaceId ?? 'none') });
      handlingAuth.current = false;
    });
  }, [signOut, workspaceId]);
  useEffect(() => {
    if (firstError && isAuthError(firstError)) recoverSession();
  }, [firstError, recoverSession]);
  useEffect(() => {
    window.addEventListener(AUTH_EXPIRED_EVENT, recoverSession);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, recoverSession);
  }, [recoverSession]);

  // Known exactly from the sources, however many comments are loaded.
  const loadedComments = (results[DOMAINS.indexOf('comments')].data as unknown[] | undefined)?.length ?? 0;
  const totalComments = ((results[DOMAINS.indexOf('sources')].data as { comments_collected: number }[] | undefined) ?? [])
    .reduce((sum, s) => sum + (s.comments_collected ?? 0), 0);

  const members = (results[DOMAINS.indexOf('members')].data as WorkspaceMemberRow[] | undefined) ?? [];
  const context = useMemo<LiveContextValue | null>(
    () =>
      workspaceId
        ? {
            workspaceId,
            members,
            isRefreshing,
            refetchAll: () => void queryClient.invalidateQueries({ queryKey: keys.all(workspaceId) }),
          }
        : null,
    [workspaceId, members, isRefreshing],
  );

  if (!workspaceId) {
    return (
      <Panel>
        <EmptyState title="No workspace selected" description="You are not a member of a workspace yet. Accept an invitation to continue." />
      </Panel>
    );
  }

  if (!ready) {
    if (firstError && !isAuthError(firstError)) {
      return (
        <Panel>
          <EmptyState
            title="Workspace data could not be loaded"
            description={toAppError(firstError).message}
            actionLabel="Try again"
            onAction={() => results.forEach((r) => r.isError && void r.refetch())}
          />
        </Panel>
      );
    }
    return (
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-10 flex items-center justify-center gap-2 text-xs text-slate-500" role="status" aria-live="polite">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading {activeWorkspace?.name ?? 'workspace'} data…
      </div>
    );
  }

  return (
    <LiveContext.Provider value={context}>
      {firstError && !isAuthError(firstError) && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5" />
            Some data could not be refreshed: {toAppError(firstError).message} Showing the last loaded data.
          </span>
          <button
            type="button"
            onClick={() => results.forEach((r) => r.isError && void r.refetch())}
            className="inline-flex items-center gap-1 font-medium text-amber-900 hover:underline"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}
      {loadedComments >= RECENT_ROWS && totalComments > loadedComments && (
        <p className="mb-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600" role="note">
          This workspace has {totalComments.toLocaleString()} comments. Lists and charts use the newest {RECENT_ROWS.toLocaleString()}; choose a video as the source in Comments to see its older ones.
        </p>
      )}
      {children}
    </LiveContext.Provider>
  );
};

export default LiveDataProvider;
