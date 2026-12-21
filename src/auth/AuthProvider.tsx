import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CURRENT_ANALYST } from '../data/demoAssets';
import { authMode, type AuthMode } from '../lib/runtimeConfig';
import type {
  AssuranceLevel,
  AuthBackend,
  AuthUser,
  TotpFactor,
  UserProfileRow,
  WorkspaceMembership,
} from './backend';
import { MFA_REQUIRED_ROLES, type WorkspaceRole } from './permissions';

/**
 * Where the signed-in user stands. RequireAuth routes on this value.
 *   disabled         auth is off (VITE_AUTH_MODE=off): demo identity, everything allowed
 *   loading          restoring the session / loading memberships
 *   signedOut        no session
 *   emailUnconfirmed session exists but the email address is not confirmed
 *   mfaVerify        user has an authenticator; this session has not used it yet
 *   noWorkspace      signed in, but not a member of any workspace (invitation pending or none)
 *   mfaEnroll        owner/admin without an authenticator: enrolment is required (D21)
 *   ready            full access according to the role in the active workspace
 */
export type AuthStatus =
  | 'disabled'
  | 'loading'
  | 'signedOut'
  | 'emailUnconfirmed'
  | 'mfaVerify'
  | 'noWorkspace'
  | 'mfaEnroll'
  | 'ready';

export interface AuthContextValue {
  mode: AuthMode;
  status: AuthStatus;
  backend: AuthBackend | null;
  user: AuthUser | null;
  profile: UserProfileRow | null;
  displayName: string;
  email: string;
  memberships: WorkspaceMembership[];
  activeWorkspace: WorkspaceMembership | null;
  role: WorkspaceRole | null;
  assurance: { current: AssuranceLevel; next: AssuranceLevel };
  factors: TotpFactor[];
  /** True after a password-recovery link was opened, until the password is changed. */
  recovery: boolean;
  loadError: string | null;
  refresh: () => Promise<void>;
  selectWorkspace: (workspaceId: string) => void;
  signOut: () => Promise<void>;
  setRecovery: (value: boolean) => void;
}

const ACTIVE_WS_KEY = 'channeliam_active_workspace';

const DEMO_MEMBERSHIP: WorkspaceMembership = {
  workspace_id: 'demo',
  name: 'Demo workspace',
  slug: 'demo',
  role: 'owner',
  is_demo: true,
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function loadBackend(mode: AuthMode): Promise<AuthBackend | null> {
  if (mode === 'supabase') {
    const { createSupabaseBackend } = await import('./supabaseBackend');
    return createSupabaseBackend();
  }
  // The mock is dropped from production builds: authMode is never 'mock' there and
  // this branch is removed because import.meta.env.DEV is false.
  if (import.meta.env.DEV && mode === 'mock') {
    const { createMockBackend } = await import('./mockBackend');
    return createMockBackend();
  }
  return null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const mode = authMode;
  const [backend, setBackend] = useState<AuthBackend | null>(null);
  const [status, setStatus] = useState<AuthStatus>(mode === 'off' ? 'disabled' : 'loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<UserProfileRow | null>(null);
  const [memberships, setMemberships] = useState<WorkspaceMembership[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(ACTIVE_WS_KEY));
  const [assurance, setAssurance] = useState<{ current: AssuranceLevel; next: AssuranceLevel }>({
    current: 'aal1',
    next: 'aal1',
  });
  const [factors, setFactors] = useState<TotpFactor[]>([]);
  const [recovery, setRecovery] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeq = useRef(0);

  /** Re-reads everything that depends on the session. */
  const hydrate = useCallback(async (b: AuthBackend) => {
    const seq = ++loadSeq.current;
    try {
      const session = await b.getSession();
      if (seq !== loadSeq.current) return;
      if (!session) {
        setUser(null);
        setProfile(null);
        setMemberships([]);
        setFactors([]);
        setAssurance({ current: 'aal1', next: 'aal1' });
        setStatus('signedOut');
        return;
      }
      setUser(session.user);
      if (!session.user.emailConfirmed) {
        setStatus('emailUnconfirmed');
        return;
      }
      const [aal, fs] = await Promise.all([b.getAssuranceLevel(), b.listTotpFactors()]);
      if (seq !== loadSeq.current) return;
      setAssurance(aal);
      setFactors(fs);
      if (aal.next === 'aal2' && aal.current === 'aal1') {
        setStatus('mfaVerify');
        return;
      }
      const [prof, ws] = await Promise.all([b.getProfile(session.user.id), b.myWorkspaces()]);
      if (seq !== loadSeq.current) return;
      setProfile(prof);
      setMemberships(ws);
      setLoadError(null);
      if (ws.length === 0) {
        setStatus('noWorkspace');
        return;
      }
      const needsMfa = ws.some((m) => MFA_REQUIRED_ROLES.includes(m.role));
      const hasVerifiedFactor = fs.some((f) => f.verified);
      setStatus(needsMfa && !hasVerifiedFactor ? 'mfaEnroll' : 'ready');
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setLoadError(e instanceof Error ? e.message : 'Could not load your workspace access.');
      setStatus('signedOut');
    }
  }, []);

  useEffect(() => {
    if (mode === 'off') return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    loadBackend(mode).then((b) => {
      if (cancelled || !b) return;
      setBackend(b);
      unsubscribe = b.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') setRecovery(true);
        if (event === 'SIGNED_OUT') {
          setRecovery(false);
          localStorage.removeItem(ACTIVE_WS_KEY);
        }
        // Defer: Supabase forbids awaiting other auth calls inside this callback.
        setTimeout(() => void hydrate(b), 0);
      });
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [mode, hydrate]);

  const refresh = useCallback(async () => {
    if (backend) await hydrate(backend);
  }, [backend, hydrate]);

  const selectWorkspace = useCallback((workspaceId: string) => {
    localStorage.setItem(ACTIVE_WS_KEY, workspaceId);
    setActiveId(workspaceId);
  }, []);

  const signOut = useCallback(async () => {
    if (!backend) return;
    await backend.signOut();
    localStorage.removeItem(ACTIVE_WS_KEY);
    setActiveId(null);
    await hydrate(backend);
  }, [backend, hydrate]);

  const value = useMemo<AuthContextValue>(() => {
    if (mode === 'off') {
      return {
        mode,
        status: 'disabled',
        backend: null,
        user: null,
        profile: null,
        displayName: CURRENT_ANALYST.name,
        email: CURRENT_ANALYST.email,
        memberships: [DEMO_MEMBERSHIP],
        activeWorkspace: DEMO_MEMBERSHIP,
        role: 'owner',
        assurance: { current: 'aal2', next: 'aal2' },
        factors: [],
        recovery: false,
        loadError: null,
        refresh: async () => undefined,
        selectWorkspace: () => undefined,
        signOut: async () => undefined,
        setRecovery: () => undefined,
      };
    }
    // The stored workspace id is only a preference: it must be one of the memberships.
    const activeWorkspace =
      memberships.find((m) => m.workspace_id === activeId) ?? memberships[0] ?? null;
    return {
      mode,
      status,
      backend,
      user,
      profile,
      displayName: profile?.full_name || user?.metadataName || user?.email.split('@')[0] || '',
      email: user?.email ?? '',
      memberships,
      activeWorkspace,
      role: activeWorkspace?.role ?? null,
      assurance,
      factors,
      recovery,
      loadError,
      refresh,
      selectWorkspace,
      signOut,
      setRecovery,
    };
  }, [mode, status, backend, user, profile, memberships, activeId, assurance, factors, recovery, loadError, refresh, selectWorkspace, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
