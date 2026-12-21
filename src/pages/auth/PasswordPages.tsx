import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { passwordProblem } from '../../auth/backend';
import { AuthLayout, Field, Notice, PrimaryButton } from './AuthLayout';

/** Step 1 of recovery: request the email. The response never reveals whether the account exists. */
export const ForgotPassword: React.FC = () => {
  const { backend } = useAuth();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backend) return;
    setBusy(true);
    setError(null);
    const res = await backend.sendPasswordReset(email.trim(), `${window.location.origin}/auth/callback`);
    setBusy(false);
    if (res.error) setError(res.error);
    else setSent(true);
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your work email and we will send you a link to choose a new password."
      footer={<Link to="/login" className="text-slate-600 hover:text-slate-900">Back to sign in</Link>}
    >
      {sent ? (
        <Notice tone="success">
          If an account exists for {email.trim()}, a reset link is on its way. The link expires in one hour.
        </Notice>
      ) : (
        <form onSubmit={onSubmit} className="space-y-3">
          {error && <Notice tone="error">{error}</Notice>}
          <Field label="Work email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <PrimaryButton type="submit" busy={busy} disabled={!backend}>
            Send reset link
          </PrimaryButton>
        </form>
      )}
    </AuthLayout>
  );
};

/** Step 2 of recovery (also used to set a first password after an invitation). */
export const ResetPassword: React.FC = () => {
  const { backend, status, recovery, setRecovery, refresh } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === 'loading') return null;
  if (status === 'signedOut') {
    return <Navigate to="/login?error=Your%20reset%20link%20has%20expired.%20Request%20a%20new%20one." replace />;
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backend) return;
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    setError(null);
    const res = await backend.updatePassword(password);
    setBusy(false);
    if (res.error) return setError(res.error);
    setRecovery(false);
    await refresh();
    navigate('/dashboard', { replace: true });
  };

  return (
    <AuthLayout
      title={recovery ? 'Choose a new password' : 'Set your password'}
      subtitle="At least 12 characters, with upper- and lower-case letters and a digit."
    >
      <form onSubmit={onSubmit} className="space-y-3">
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="New password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Field label="Confirm new password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <PrimaryButton type="submit" busy={busy} disabled={!backend}>
          Save password
        </PrimaryButton>
      </form>
    </AuthLayout>
  );
};

/** Shown when the account exists but its email address has not been confirmed. */
export const VerifyEmail: React.FC = () => {
  const { backend, email, status, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  if (status === 'signedOut') return <Navigate to="/login" replace />;
  if (status !== 'emailUnconfirmed' && status !== 'loading') return <Navigate to="/dashboard" replace />;

  const resend = async () => {
    if (!backend) return;
    setBusy(true);
    const res = await backend.resendEmailConfirmation(email, `${window.location.origin}/auth/callback`);
    setBusy(false);
    setNote(res.error ? { tone: 'error', text: res.error } : { tone: 'success', text: `A new confirmation link was sent to ${email}.` });
  };

  return (
    <AuthLayout
      title="Confirm your email address"
      subtitle={`Open the confirmation link we sent to ${email} to finish setting up your account.`}
      footer={
        <button type="button" onClick={() => void signOut()} className="text-slate-600 hover:text-slate-900">
          Use a different account
        </button>
      }
    >
      <div className="space-y-3">
        {note && <Notice tone={note.tone}>{note.text}</Notice>}
        <PrimaryButton type="button" busy={busy} onClick={() => void resend()}>
          Resend confirmation email
        </PrimaryButton>
      </div>
    </AuthLayout>
  );
};
