import type { Session, User } from '@supabase/supabase-js';
import { getSupabase } from '../lib/supabase';
import {
  friendlyAuthError,
  type AuthBackend,
  type AuthEvent,
  type AuthSession,
  type PendingInvitation,
  type RedirectResult,
  type UserProfileRow,
  type WorkspaceMemberRow,
  type WorkspaceMembership,
} from './backend';

function toAuthUser(user: User) {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const name = (meta.full_name ?? meta.name) as string | undefined;
  return {
    id: user.id,
    email: user.email ?? '',
    emailConfirmed: Boolean(user.email_confirmed_at),
    metadataName: typeof name === 'string' && name.trim() ? name.trim() : undefined,
  };
}

function toSession(session: Session | null): AuthSession | null {
  return session?.user ? { user: toAuthUser(session.user) } : null;
}

const err = (e: { message?: string; code?: string } | null | undefined) =>
  e ? { error: friendlyAuthError(e.message, e.code) } : {};

/** Real Supabase Auth, using only the publishable key. */
export function createSupabaseBackend(): AuthBackend {
  const sb = getSupabase();

  return {
    kind: 'supabase',

    async getSession() {
      const { data } = await sb.auth.getSession();
      return toSession(data.session);
    },

    onAuthStateChange(cb) {
      const { data } = sb.auth.onAuthStateChange((event, session) => {
        cb(event as AuthEvent, toSession(session));
      });
      return () => data.subscription.unsubscribe();
    },

    async signInWithPassword(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      return err(error);
    },

    async signInWithGoogle(redirectTo) {
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo, queryParams: { prompt: 'select_account' } },
      });
      return err(error);
    },

    async sendMagicLink(email, redirectTo) {
      const { error } = await sb.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
      });
      return err(error);
    },

    async sendPasswordReset(email, redirectTo) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
      return err(error);
    },

    async resendEmailConfirmation(email, redirectTo) {
      const { error } = await sb.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: redirectTo },
      });
      return err(error);
    },

    async updatePassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      return err(error);
    },

    async completeRedirect(url): Promise<RedirectResult> {
      const query = url.searchParams;
      const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
      const providerError =
        query.get('error_description') ?? hash.get('error_description') ?? query.get('error') ?? hash.get('error');
      if (providerError) {
        return { error: friendlyAuthError(providerError, query.get('error_code') ?? hash.get('error_code') ?? undefined) };
      }

      // 1. Email links built from {{ .TokenHash }} (recommended templates).
      const tokenHash = query.get('token_hash');
      const type = query.get('type') ?? undefined;
      if (tokenHash && type) {
        const { error } = await sb.auth.verifyOtp({
          token_hash: tokenHash,
          type: type as 'signup' | 'invite' | 'magiclink' | 'recovery' | 'email_change' | 'email',
        });
        return { ...err(error), type };
      }

      // 2. PKCE code (OAuth, magic link, recovery started from this browser).
      const code = query.get('code');
      if (code) {
        const { error } = await sb.auth.exchangeCodeForSession(code);
        return { ...err(error), type };
      }

      // 3. Implicit tokens in the hash (default admin invite emails).
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token');
      if (accessToken && refreshToken) {
        const { error } = await sb.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        return { ...err(error), type: hash.get('type') ?? type };
      }

      return { error: 'This sign-in link is incomplete or has already been used.' };
    },

    async signOut() {
      // 'local' ends this browser's session and revokes its refresh token.
      const { error } = await sb.auth.signOut({ scope: 'local' });
      return err(error);
    },

    async getAssuranceLevel() {
      const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error || !data) return { current: 'aal1', next: 'aal1' };
      return {
        current: data.currentLevel === 'aal2' ? 'aal2' : 'aal1',
        next: data.nextLevel === 'aal2' ? 'aal2' : 'aal1',
      };
    },

    async listTotpFactors() {
      const { data, error } = await sb.auth.mfa.listFactors();
      if (error || !data) return [];
      return data.all
        .filter((f) => f.factor_type === 'totp')
        .map((f) => ({ id: f.id, friendlyName: f.friendly_name ?? 'Authenticator app', verified: f.status === 'verified' }));
    },

    async enrollTotp() {
      // Remove abandoned, unverified enrolments first (Supabase limits factor count).
      const { data: existing } = await sb.auth.mfa.listFactors();
      for (const f of existing?.all ?? []) {
        if (f.factor_type === 'totp' && f.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data, error } = await sb.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
      });
      if (error || !data) return { error: friendlyAuthError(error?.message, error?.code) };
      return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
    },

    async verifyTotp(factorId, code) {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code });
      return err(error);
    },

    async unenrollFactor(factorId) {
      const { error } = await sb.auth.mfa.unenroll({ factorId });
      return err(error);
    },

    async getProfile(userId) {
      const { data } = await sb
        .from('user_profiles')
        .select('id, full_name, avatar_path, job_title')
        .eq('id', userId)
        .maybeSingle();
      return (data as UserProfileRow | null) ?? null;
    },

    async myWorkspaces() {
      const { data, error } = await sb.rpc('my_workspaces');
      if (error) throw new Error(friendlyAuthError(error.message, error.code));
      return (data ?? []) as WorkspaceMembership[];
    },

    async myPendingInvitations() {
      const { data, error } = await sb.rpc('my_pending_invitations');
      if (error) throw new Error(friendlyAuthError(error.message, error.code));
      return (data ?? []) as PendingInvitation[];
    },

    async acceptInvitation(invitationId) {
      const { error } = await sb.rpc('accept_invitation', { p_invitation_id: invitationId });
      return err(error);
    },

    async listWorkspaceMembers(workspaceId) {
      const { data, error } = await sb.rpc('list_workspace_members', { p_workspace: workspaceId });
      if (error) return { error: friendlyAuthError(error.message, error.code) };
      return (data ?? []) as WorkspaceMemberRow[];
    },
  };
}
