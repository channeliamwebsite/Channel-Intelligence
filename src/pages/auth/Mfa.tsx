import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { safeNextPath, type TotpEnrollment } from '../../auth/backend';
import { AuthLayout, Field, Notice, PrimaryButton } from './AuthLayout';

/**
 * Two-step verification with an authenticator app (TOTP).
 *   enrol  – owners/admins without a factor (required, D21), or anyone from Settings
 *   verify – users who have a factor, to raise this session to aal2
 */
export const Mfa: React.FC = () => {
  const { backend, status, factors, signOut, refresh } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const enrolOnly = params.get('enroll') === '1';
  const verified = factors.find((f) => f.verified);
  const mode: 'enroll' | 'verify' = verified && !enrolOnly ? 'verify' : 'enroll';

  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enrollStarted = useRef(false);

  useEffect(() => {
    if (mode !== 'enroll' || !backend || enrollStarted.current) return;
    if (status !== 'mfaEnroll' && !enrolOnly) return;
    enrollStarted.current = true;
    void backend.enrollTotp().then((res) => {
      if ('error' in res) setError(res.error);
      else setEnrollment(res);
    });
  }, [mode, backend, status, enrolOnly]);

  if (status === 'loading') return null;
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  if (status === 'ready' && !enrolOnly) return <Navigate to={next} replace />;
  if (status === 'noWorkspace') return <Navigate to="/accept-invite" replace />;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backend) return;
    const factorId = mode === 'verify' ? verified!.id : enrollment?.factorId;
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const res = await backend.verifyTotp(factorId, code.replace(/\s/g, ''));
    setBusy(false);
    if (res.error) {
      setError(res.error);
      setCode('');
      return;
    }
    await refresh();
    navigate(next, { replace: true });
  };

  return (
    <AuthLayout
      title={mode === 'verify' ? 'Two-step verification' : 'Set up two-step verification'}
      subtitle={
        mode === 'verify'
          ? 'Enter the 6-digit code from your authenticator app.'
          : 'Owner and admin accounts must use an authenticator app. Scan the QR code with Google Authenticator, Microsoft Authenticator, 1Password or a similar app, then enter the 6-digit code it shows.'
      }
      footer={
        <button type="button" onClick={() => void signOut()} className="text-slate-600 hover:text-slate-900">
          Sign out
        </button>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {error && <Notice tone="error">{error}</Notice>}
        {mode === 'enroll' && (
          enrollment ? (
            <div className="flex flex-col items-center gap-2">
              <img src={enrollment.qrCode} alt="QR code for your authenticator app" className="h-40 w-40 border border-slate-200 rounded-md" />
              <div className="text-[11px] text-slate-500 text-center">
                Cannot scan? Enter this key manually:
                <div className="font-mono text-slate-700 break-all mt-0.5 select-all">{enrollment.secret}</div>
              </div>
            </div>
          ) : (
            !error && <div className="text-xs text-slate-500 text-center py-6">Preparing your QR code…</div>
          )
        )}
        <Field
          label="Verification code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]{6,7}"
          maxLength={7}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="123 456"
        />
        <PrimaryButton type="submit" busy={busy} disabled={!backend || (mode === 'enroll' && !enrollment)}>
          {mode === 'verify' ? 'Verify' : 'Turn on two-step verification'}
        </PrimaryButton>
      </form>
    </AuthLayout>
  );
};
