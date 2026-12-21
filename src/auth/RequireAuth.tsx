import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { FullPageLoader } from '../pages/auth/AuthLayout';

/**
 * Protects the 13 application routes. With auth off (demo mode) it renders the app
 * unchanged. Otherwise it sends the user to whichever step is missing: sign-in,
 * email confirmation, two-step verification, invitation, MFA enrolment.
 */
export const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { status, recovery } = useAuth();
  const location = useLocation();
  const next = encodeURIComponent(location.pathname + location.search);

  if (status === 'disabled') return <>{children}</>;
  if (status === 'loading') return <FullPageLoader label="Checking your session" />;
  if (status === 'signedOut') return <Navigate to={`/login?next=${next}`} replace />;
  if (recovery) return <Navigate to="/auth/reset-password" replace />;
  if (status === 'emailUnconfirmed') return <Navigate to="/auth/verify-email" replace />;
  if (status === 'mfaVerify' || status === 'mfaEnroll') {
    return <Navigate to={`/auth/mfa?next=${next}`} replace />;
  }
  if (status === 'noWorkspace') return <Navigate to="/accept-invite" replace />;
  return <>{children}</>;
};

/** Public auth pages: unavailable (redirect to the app) when auth is off. */
export const AuthPagesOnly: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { status } = useAuth();
  if (status === 'disabled') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
};
