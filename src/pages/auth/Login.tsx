import React, { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { safeNextPath } from '../../auth/backend';
import { AuthLayout, Field, Notice, PrimaryButton, SecondaryButton } from './AuthLayout';

// Google sign-in is not part of this deployment (not configured in Supabase).
// The button and its "or" divider stay hidden unless this is switched on together
// with the Google provider. Email/password and magic links are unaffected.
const GOOGLE_SIGN_IN_ENABLED = false;

const GoogleMark = () => (
  <svg viewBox="0 0 18 18" className="h-3.5 w-3.5" aria-hidden="true">
    <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
    <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
    <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
    <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
  </svg>
);

export const Login: React.FC = () => {
  const { backend, status, loadError } = useAuth();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'password' | 'google' | 'magic' | null>(null);
  const [error, setError] = useState<string | null>(params.get('error'));
  const [info, setInfo] = useState<string | null>(null);

  if (status === 'ready') return <Navigate to={next} replace />;
  if (status === 'mfaVerify' || status === 'mfaEnroll') {
    return <Navigate to={`/auth/mfa?next=${encodeURIComponent(next)}`} replace />;
  }
  if (status === 'noWorkspace') return <Navigate to="/accept-invite" replace />;
  if (status === 'emailUnconfirmed') return <Navigate to="/auth/verify-email" replace />;

  const callback = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  const run = async (kind: 'password' | 'google' | 'magic', fn: () => Promise<{ error?: string }>) => {
    setBusy(kind);
    setError(null);
    setInfo(null);
    const res = await fn();
    setBusy(null);
    if (res.error) setError(res.error);
    return !res.error;
  };

  const onPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!backend) return;
    void run('password', () => backend.signInWithPassword(email.trim(), password));
  };

  const onMagic = async () => {
    if (!backend) return;
    if (!email.trim()) {
      setError('Enter your email address first.');
      return;
    }
    const ok = await run('magic', () => backend.sendMagicLink(email.trim(), callback));
    if (ok) setInfo(`We sent a sign-in link to ${email.trim()}. It expires in one hour.`);
  };

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Access is by invitation. Use the email address your invitation was sent to."
      footer={
        <Link to="/auth/forgot-password" className="text-slate-600 hover:text-slate-900">
          Forgot your password?
        </Link>
      }
    >
      <div className="space-y-4">
        {(error || loadError) && <Notice tone="error">{error ?? loadError}</Notice>}
        {info && <Notice tone="success">{info}</Notice>}

        {GOOGLE_SIGN_IN_ENABLED && (
          <>
            <SecondaryButton
              type="button"
              disabled={!backend || busy !== null}
              onClick={() => backend && void run('google', () => backend.signInWithGoogle(callback))}
            >
              <GoogleMark />
              {busy === 'google' ? 'Redirecting to Google…' : 'Continue with Google'}
            </SecondaryButton>

            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <div className="h-px flex-1 bg-slate-200" />
              or
              <div className="h-px flex-1 bg-slate-200" />
            </div>
          </>
        )}

        <form onSubmit={onPassword} className="space-y-3">
          <Field
            label="Work email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <PrimaryButton type="submit" busy={busy === 'password'} disabled={!backend || busy !== null}>
            Sign in
          </PrimaryButton>
        </form>

        <button
          type="button"
          onClick={() => void onMagic()}
          disabled={!backend || busy !== null}
          className="w-full text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-60"
        >
          {busy === 'magic' ? 'Sending link…' : 'Email me a sign-in link instead'}
        </button>
      </div>
    </AuthLayout>
  );
};
