import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { safeNextPath } from '../../auth/backend';
import { AuthLayout, FullPageLoader, Notice } from './AuthLayout';

/**
 * Landing page for every email link and OAuth redirect: sign-in links, email
 * confirmation, invitations, password recovery and Google sign-in.
 */
export const AuthCallback: React.FC = () => {
  const { backend, refresh, setRecovery } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!backend || started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const next = safeNextPath(url.searchParams.get('next'));
    // Remove tokens from the address bar and history straight away.
    window.history.replaceState(null, '', url.pathname);
    void (async () => {
      const result = await backend.completeRedirect(url);
      if (result.error) {
        setError(result.error);
        return;
      }
      await refresh();
      if (result.type === 'recovery') {
        setRecovery(true);
        navigate('/auth/reset-password', { replace: true });
      } else if (result.type === 'invite') {
        navigate('/accept-invite', { replace: true });
      } else {
        navigate(next, { replace: true });
      }
    })();
  }, [backend, navigate, refresh, setRecovery]);

  if (!error) return <FullPageLoader label="Signing you in" />;
  return (
    <AuthLayout title="This link did not work">
      <div className="space-y-4">
        <Notice tone="error">{error}</Notice>
        <Link to="/login" className="block text-center text-xs font-medium text-blue-600 hover:text-blue-700">
          Back to sign in
        </Link>
      </div>
    </AuthLayout>
  );
};
