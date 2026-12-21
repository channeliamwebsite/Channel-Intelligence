/**
 * DEVELOPMENT-ONLY fake auth backend (VITE_AUTH_MODE=mock).
 *
 * Lets every authentication flow be exercised locally without a Supabase stack and
 * without creating users or sending email from the production project. It is loaded
 * through a dynamic import guarded by import.meta.env.DEV, so production builds do
 * not contain it.
 *
 * It mirrors the database rules from migrations 0003/0004 that the UI depends on:
 * invitations only for the matching confirmed email, MFA (aal2) for owner/admin
 * rights, member emails visible to owners/admins only. It is NOT a security model.
 *
 * Test accounts (fake, browser-local; see docs/AUTH_IMPLEMENTATION_REPORT.md):
 *   password for all: MOCK_PASSWORD below · authenticator code: MOCK_TOTP_CODE
 */
import type {
  AssuranceLevel,
  AuthBackend,
  AuthEvent,
  AuthSession,
  PendingInvitation,
  Result,
  TotpFactor,
  WorkspaceMemberRow,
  WorkspaceMembership,
} from './backend';
import type { WorkspaceRole } from './permissions';

export const MOCK_PASSWORD = 'Mock-Password-2026';
export const MOCK_TOTP_CODE = '123456';
const STORAGE_KEY = 'channeliam_mock_auth_v1';

interface MockUser {
  id: string;
  email: string;
  fullName: string;
  emailConfirmed: boolean;
  password: string;
}
interface MockFactor extends TotpFactor {
  userId: string;
}
interface MockInvitation {
  id: string;
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
  acceptedAt: string | null;
}
export interface MockEmail {
  id: string;
  to: string;
  subject: string;
  link: string;
  sentAt: string;
  used: boolean;
}
interface MockState {
  sessionUserId: string | null;
  aal: AssuranceLevel;
  users: MockUser[];
  workspaces: { id: string; name: string; slug: string; isDemo: boolean }[];
  members: { workspaceId: string; userId: string; role: WorkspaceRole; joinedAt: string }[];
  factors: MockFactor[];
  invitations: MockInvitation[];
  outbox: MockEmail[];
}

const WS1 = 'mock-ws-channeliam';
const WS2 = 'mock-ws-mena';

function seed(): MockState {
  const now = new Date().toISOString();
  const week = new Date(Date.now() + 7 * 864e5).toISOString();
  const users: MockUser[] = [
    ['u-owner', 'owner@mock.test', 'Olivia Owner', true],
    ['u-admin', 'admin@mock.test', 'Aditya Admin', true],
    ['u-analyst', 'analyst@mock.test', 'Anaya Analyst', true],
    ['u-reviewer', 'reviewer@mock.test', 'Rahul Reviewer', true],
    ['u-viewer', 'viewer@mock.test', 'Vera Viewer', true],
    ['u-invitee', 'invitee@mock.test', 'Ishaan Invitee', true],
    ['u-unconfirmed', 'unconfirmed@mock.test', 'Uma Unconfirmed', false],
    ['u-google', 'google.user@mock.test', 'Gauri Google', true],
  ].map(([id, email, fullName, emailConfirmed]) => ({
    id: id as string,
    email: email as string,
    fullName: fullName as string,
    emailConfirmed: emailConfirmed as boolean,
    password: MOCK_PASSWORD,
  }));
  return {
    sessionUserId: null,
    aal: 'aal1',
    users,
    workspaces: [
      { id: WS1, name: 'Channeliam (mock)', slug: 'channeliam', isDemo: true },
      { id: WS2, name: 'MENA Desk (mock)', slug: 'mena-desk', isDemo: true },
    ],
    members: [
      { workspaceId: WS1, userId: 'u-owner', role: 'owner', joinedAt: now },
      { workspaceId: WS1, userId: 'u-admin', role: 'admin', joinedAt: now },
      { workspaceId: WS1, userId: 'u-analyst', role: 'analyst', joinedAt: now },
      { workspaceId: WS2, userId: 'u-analyst', role: 'viewer', joinedAt: now },
      { workspaceId: WS1, userId: 'u-reviewer', role: 'reviewer', joinedAt: now },
      { workspaceId: WS1, userId: 'u-viewer', role: 'viewer', joinedAt: now },
      { workspaceId: WS1, userId: 'u-unconfirmed', role: 'viewer', joinedAt: now },
      { workspaceId: WS1, userId: 'u-google', role: 'reviewer', joinedAt: now },
    ],
    factors: [{ id: 'f-owner', userId: 'u-owner', friendlyName: 'Authenticator app', verified: true }],
    invitations: [
      { id: 'inv-1', workspaceId: WS1, email: 'invitee@mock.test', role: 'analyst', expiresAt: week, acceptedAt: null },
    ],
    outbox: [
      {
        id: 'mail-invite-1',
        to: 'invitee@mock.test',
        subject: 'You have been invited to Channeliam (mock)',
        link: '/auth/callback?token_hash=mock-invite-1&type=invite&next=/accept-invite',
        sentAt: now,
        used: false,
      },
    ],
  };
}

function load(): MockState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as MockState;
  } catch {
    /* fall through to seed */
  }
  const s = seed();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  return s;
}

const delay = () => new Promise((r) => setTimeout(r, 150));

export function createMockBackend(): AuthBackend & {
  readOutbox(): MockEmail[];
  resetMock(): void;
} {
  let state = load();
  const listeners = new Set<(e: AuthEvent, s: AuthSession | null) => void>();
  const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  const me = () => state.users.find((u) => u.id === state.sessionUserId) ?? null;
  const session = (): AuthSession | null => {
    const u = me();
    return u ? { user: { id: u.id, email: u.email, emailConfirmed: u.emailConfirmed, metadataName: u.fullName } } : null;
  };
  const emit = (e: AuthEvent) => {
    const s = session();
    listeners.forEach((l) => l(e, s));
  };
  const byEmail = (email: string) =>
    state.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  const mail = (to: string, subject: string, link: string) => {
    state.outbox.unshift({ id: `mail-${Date.now()}`, to, subject, link, sentAt: new Date().toISOString(), used: false });
  };
  const isAdminAal2 = (ws: string) =>
    state.aal === 'aal2' &&
    state.members.some((m) => m.workspaceId === ws && m.userId === state.sessionUserId && (m.role === 'owner' || m.role === 'admin'));
  const pathOf = (redirectTo: string) => {
    try {
      const u = new URL(redirectTo);
      return u.pathname + u.search;
    } catch {
      return redirectTo;
    }
  };

  return {
    kind: 'mock',

    readOutbox: () => load().outbox,
    resetMock() {
      state = seed();
      save();
      emit('SIGNED_OUT');
    },

    async getSession() {
      state = load();
      return session();
    },

    onAuthStateChange(cb) {
      listeners.add(cb);
      queueMicrotask(() => cb('INITIAL_SESSION', session()));
      return () => listeners.delete(cb);
    },

    async signInWithPassword(email, password): Promise<Result> {
      await delay();
      const u = byEmail(email);
      if (!u || u.password !== password) return { error: 'The email or password is incorrect.' };
      if (!u.emailConfirmed) {
        return { error: 'Please confirm your email address first. Check your inbox for the confirmation link.' };
      }
      state.sessionUserId = u.id;
      state.aal = 'aal1';
      save();
      emit('SIGNED_IN');
      return {};
    },

    async signInWithGoogle(redirectTo) {
      await delay();
      // Simulates the provider round-trip: full-page redirect back with a code.
      const target = new URL(pathOf(redirectTo), window.location.origin);
      target.searchParams.set('code', 'mock-google-code');
      window.location.assign(target.toString());
      return {};
    },

    async sendMagicLink(email, redirectTo) {
      await delay();
      const u = byEmail(email);
      if (!u) return { error: 'There is no account for this email. Access is by invitation only.' };
      const t = new URL(pathOf(redirectTo), window.location.origin);
      t.searchParams.set('token_hash', `mock-magic-${u.id}-${Date.now()}`);
      t.searchParams.set('type', 'magiclink');
      mail(u.email, 'Your sign-in link', t.pathname + t.search);
      save();
      return {};
    },

    async sendPasswordReset(email, redirectTo) {
      await delay();
      const u = byEmail(email);
      if (u) {
        const t = new URL(pathOf(redirectTo), window.location.origin);
        t.searchParams.set('token_hash', `mock-recovery-${u.id}-${Date.now()}`);
        t.searchParams.set('type', 'recovery');
        mail(u.email, 'Reset your password', t.pathname + t.search);
        save();
      }
      return {}; // same response whether or not the account exists
    },

    async resendEmailConfirmation(email, redirectTo) {
      await delay();
      const u = byEmail(email);
      if (u && !u.emailConfirmed) {
        const t = new URL(pathOf(redirectTo), window.location.origin);
        t.searchParams.set('token_hash', `mock-signup-${u.id}-${Date.now()}`);
        t.searchParams.set('type', 'signup');
        mail(u.email, 'Confirm your email address', t.pathname + t.search);
        save();
      }
      return {};
    },

    async updatePassword(password) {
      await delay();
      const u = me();
      if (!u) return { error: 'Your session has expired. Sign in again.' };
      if (u.password === password) return { error: 'The new password must be different from the current one.' };
      u.password = password;
      save();
      emit('USER_UPDATED');
      return {};
    },

    async completeRedirect(url) {
      await delay();
      state = load();
      const q = url.searchParams;
      if (q.get('error_description')) return { error: q.get('error_description')! };
      if (q.get('code') === 'mock-google-code') {
        state.sessionUserId = 'u-google';
        state.aal = 'aal1';
        save();
        emit('SIGNED_IN');
        return {};
      }
      const tokenHash = q.get('token_hash');
      const type = q.get('type') ?? undefined;
      if (!tokenHash) return { error: 'This sign-in link is incomplete or has already been used.' };
      const email = state.outbox.find((m) => m.link.includes(tokenHash));
      if (!email || email.used) return { error: 'This link has expired. Request a new one.' };
      const u = byEmail(email.to);
      if (!u) return { error: 'This link has expired. Request a new one.' };
      email.used = true;
      u.emailConfirmed = true; // clicking any email link proves the address
      state.sessionUserId = u.id;
      state.aal = 'aal1';
      save();
      emit(type === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN');
      return { type };
    },

    async signOut() {
      await delay();
      state.sessionUserId = null;
      state.aal = 'aal1';
      save();
      emit('SIGNED_OUT');
      return {};
    },

    async getAssuranceLevel() {
      const hasVerified = state.factors.some((f) => f.userId === state.sessionUserId && f.verified);
      return { current: state.aal, next: hasVerified ? 'aal2' : state.aal };
    },

    async listTotpFactors() {
      return state.factors.filter((f) => f.userId === state.sessionUserId).map(({ userId: _u, ...f }) => f);
    },

    async enrollTotp() {
      await delay();
      if (!state.sessionUserId) return { error: 'Your session has expired. Sign in again.' };
      state.factors = state.factors.filter((f) => !(f.userId === state.sessionUserId && !f.verified));
      const id = `f-${Date.now()}`;
      state.factors.push({ id, userId: state.sessionUserId, friendlyName: 'Authenticator app', verified: false });
      save();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#fff" stroke="#0f172a"/><text x="80" y="76" font-size="13" text-anchor="middle" font-family="monospace">MOCK QR</text><text x="80" y="96" font-size="11" text-anchor="middle" font-family="monospace">code ${MOCK_TOTP_CODE}</text></svg>`;
      return { factorId: id, qrCode: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, secret: 'MOCKSECRETJBSWY3DPEHPK3PXP' };
    },

    async verifyTotp(factorId, code) {
      await delay();
      const f = state.factors.find((x) => x.id === factorId && x.userId === state.sessionUserId);
      if (!f) return { error: 'This authenticator is no longer registered. Start again.' };
      if (code.trim() !== MOCK_TOTP_CODE) {
        return { error: 'That code is not valid. Check your authenticator app and try again.' };
      }
      f.verified = true;
      state.aal = 'aal2';
      save();
      emit('MFA_CHALLENGE_VERIFIED');
      return {};
    },

    async unenrollFactor(factorId) {
      await delay();
      if (state.aal !== 'aal2') return { error: 'Verify with your authenticator app before removing it.' };
      state.factors = state.factors.filter((f) => !(f.id === factorId && f.userId === state.sessionUserId));
      state.aal = 'aal1';
      save();
      emit('USER_UPDATED');
      return {};
    },

    async getProfile(userId) {
      const u = state.users.find((x) => x.id === userId);
      return u ? { id: u.id, full_name: u.fullName, avatar_path: null, job_title: null } : null;
    },

    async myWorkspaces(): Promise<WorkspaceMembership[]> {
      return state.members
        .filter((m) => m.userId === state.sessionUserId)
        .map((m) => {
          const w = state.workspaces.find((x) => x.id === m.workspaceId)!;
          return { workspace_id: w.id, name: w.name, slug: w.slug, role: m.role, is_demo: w.isDemo };
        });
    },

    async myPendingInvitations(): Promise<PendingInvitation[]> {
      const u = me();
      if (!u || !u.emailConfirmed) return [];
      return state.invitations
        .filter((i) => i.email === u.email && !i.acceptedAt && new Date(i.expiresAt) > new Date())
        .map((i) => ({
          invitation_id: i.id,
          workspace_id: i.workspaceId,
          workspace_name: state.workspaces.find((w) => w.id === i.workspaceId)!.name,
          role: i.role,
          expires_at: i.expiresAt,
        }));
    },

    async acceptInvitation(invitationId) {
      await delay();
      const u = me();
      const inv = state.invitations.find((i) => i.id === invitationId);
      if (!u || !u.emailConfirmed || !inv || inv.acceptedAt || inv.email !== u.email || new Date(inv.expiresAt) <= new Date()) {
        return { error: 'This invitation is not valid for your account. It may have expired, been revoked or been sent to another email address.' };
      }
      if (!state.members.some((m) => m.workspaceId === inv.workspaceId && m.userId === u.id)) {
        state.members.push({ workspaceId: inv.workspaceId, userId: u.id, role: inv.role, joinedAt: new Date().toISOString() });
      }
      inv.acceptedAt = new Date().toISOString();
      save();
      return {};
    },

    async listWorkspaceMembers(workspaceId): Promise<WorkspaceMemberRow[] | { error: string }> {
      if (!state.members.some((m) => m.workspaceId === workspaceId && m.userId === state.sessionUserId)) {
        return { error: 'Not a member of this workspace' };
      }
      const showEmail = isAdminAal2(workspaceId);
      return state.members
        .filter((m) => m.workspaceId === workspaceId)
        .map((m) => {
          const u = state.users.find((x) => x.id === m.userId)!;
          return {
            user_id: u.id,
            full_name: u.fullName,
            avatar_path: null,
            job_title: null,
            role: m.role,
            email: showEmail ? u.email : null,
            joined_at: m.joinedAt,
          };
        });
    },
  };
}
