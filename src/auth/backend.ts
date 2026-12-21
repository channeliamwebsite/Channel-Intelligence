import type { WorkspaceRole } from './permissions';

/**
 * The auth operations the app needs, independent of how they are provided.
 * `createSupabaseBackend` is the real implementation; a development-only mock
 * (src/auth/mockBackend.ts) implements the same interface for local testing.
 */
export interface AuthUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
  /** Display name from the identity provider, when available. */
  metadataName?: string;
}

export interface AuthSession {
  user: AuthUser;
}

export type AuthEvent =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'
  | 'PASSWORD_RECOVERY'
  | 'MFA_CHALLENGE_VERIFIED';

export type AssuranceLevel = 'aal1' | 'aal2';

export interface TotpFactor {
  id: string;
  friendlyName: string;
  verified: boolean;
}

export interface TotpEnrollment {
  factorId: string;
  /** SVG image of the QR code, as a data: URL. */
  qrCode: string;
  /** Text secret for manual entry in an authenticator app. */
  secret: string;
}

export interface UserProfileRow {
  id: string;
  full_name: string;
  avatar_path: string | null;
  job_title: string | null;
}

export interface WorkspaceMembership {
  workspace_id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  is_demo: boolean;
}

export interface PendingInvitation {
  invitation_id: string;
  workspace_id: string;
  workspace_name: string;
  role: WorkspaceRole;
  expires_at: string;
}

export interface WorkspaceMemberRow {
  user_id: string;
  full_name: string;
  avatar_path: string | null;
  job_title: string | null;
  role: WorkspaceRole;
  email: string | null;
  joined_at: string;
}

/** Outcome of completing an email / OAuth redirect. */
export interface RedirectResult {
  error?: string;
  /** Link type when known (recovery, invite, signup, magiclink, email_change). */
  type?: string;
}

export interface Result {
  error?: string;
}

export interface AuthBackend {
  readonly kind: 'supabase' | 'mock';
  getSession(): Promise<AuthSession | null>;
  onAuthStateChange(cb: (event: AuthEvent, session: AuthSession | null) => void): () => void;

  signInWithPassword(email: string, password: string): Promise<Result>;
  signInWithGoogle(redirectTo: string): Promise<Result>;
  /** Magic link for EXISTING users only (sign-ups are disabled). */
  sendMagicLink(email: string, redirectTo: string): Promise<Result>;
  sendPasswordReset(email: string, redirectTo: string): Promise<Result>;
  resendEmailConfirmation(email: string, redirectTo: string): Promise<Result>;
  updatePassword(password: string): Promise<Result>;
  /** Completes a redirect from an email link or OAuth provider. */
  completeRedirect(url: URL): Promise<RedirectResult>;
  signOut(): Promise<Result>;

  getAssuranceLevel(): Promise<{ current: AssuranceLevel; next: AssuranceLevel }>;
  listTotpFactors(): Promise<TotpFactor[]>;
  enrollTotp(): Promise<TotpEnrollment | { error: string }>;
  /** Challenge + verify in one step; raises the session to aal2 on success. */
  verifyTotp(factorId: string, code: string): Promise<Result>;
  unenrollFactor(factorId: string): Promise<Result>;

  getProfile(userId: string): Promise<UserProfileRow | null>;
  myWorkspaces(): Promise<WorkspaceMembership[]>;
  myPendingInvitations(): Promise<PendingInvitation[]>;
  acceptInvitation(invitationId: string): Promise<Result>;
  listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberRow[] | { error: string }>;
}

/** Turns Supabase / network errors into short, user-facing messages. */
export function friendlyAuthError(message: string | undefined, code?: string): string {
  const m = (message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || m.includes('invalid login credentials')) {
    return 'The email or password is incorrect.';
  }
  if (code === 'email_not_confirmed' || m.includes('email not confirmed')) {
    return 'Please confirm your email address first. Check your inbox for the confirmation link.';
  }
  if (code === 'otp_disabled' || m.includes('signups not allowed') || m.includes('signup')) {
    return 'There is no account for this email. Access is by invitation only.';
  }
  if (code === 'over_email_send_rate_limit' || m.includes('rate limit')) {
    return 'Too many attempts. Please wait a minute and try again.';
  }
  if (code === 'mfa_verification_failed' || m.includes('invalid totp') || m.includes('invalid code')) {
    return 'That code is not valid. Check your authenticator app and try again.';
  }
  if (code === 'weak_password' || m.includes('password should')) {
    return 'Choose a stronger password: at least 12 characters with upper- and lower-case letters and a digit.';
  }
  if (code === 'same_password') return 'The new password must be different from the current one.';
  if (m.includes('provider is not enabled') || code === 'validation_failed' && m.includes('provider')) {
    return 'Google sign-in is not configured for this workspace yet.';
  }
  if (m.includes('expired') || code === 'otp_expired' || code === 'flow_state_expired') {
    return 'This link has expired. Request a new one.';
  }
  if (m.includes('failed to fetch') || m.includes('network')) {
    return 'Cannot reach the sign-in service. Check your connection and try again.';
  }
  if (m.includes('invitation is not valid')) {
    return 'This invitation is not valid for your account. It may have expired, been revoked or been sent to another email address.';
  }
  return message || 'Something went wrong. Please try again.';
}

/** Password rules, kept identical to supabase/config.jsonc (min 12, upper+lower+digit). */
export function passwordProblem(password: string): string | null {
  if (password.length < 12) return 'Use at least 12 characters.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Include upper- and lower-case letters and at least one digit.';
  }
  return null;
}

/** Only same-origin, path-only redirect targets are allowed (prevents open redirects). */
export function safeNextPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  return raw;
}
