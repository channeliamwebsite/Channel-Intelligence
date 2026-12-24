import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/common/ToastProvider';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider } from './auth/AuthProvider';
import { AuthPagesOnly, RequireAuth } from './auth/RequireAuth';
import { FullPageLoader } from './pages/auth/AuthLayout';

// Each page is a separate chunk, loaded on first visit. The Suspense fallback
// and error boundary live in AppShell (RouteBoundary) so the shell stays visible.
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Comments = lazy(() => import('./pages/Comments').then((m) => ({ default: m.Comments })));
const Profiles = lazy(() => import('./pages/Profiles').then((m) => ({ default: m.Profiles })));
const ProfileDetail = lazy(() =>
  import('./pages/ProfileDetail').then((m) => ({ default: m.ProfileDetail })),
);
const Companies = lazy(() => import('./pages/Companies').then((m) => ({ default: m.Companies })));
const CompanyDetail = lazy(() =>
  import('./pages/CompanyDetail').then((m) => ({ default: m.CompanyDetail })),
);
const ResearchQueue = lazy(() =>
  import('./pages/ResearchQueue').then((m) => ({ default: m.ResearchQueue })),
);
const Leads = lazy(() => import('./pages/Leads').then((m) => ({ default: m.Leads })));
const VerificationQueue = lazy(() =>
  import('./pages/VerificationQueue').then((m) => ({ default: m.VerificationQueue })),
);
const Analytics = lazy(() => import('./pages/Analytics').then((m) => ({ default: m.Analytics })));
const Sources = lazy(() => import('./pages/Sources').then((m) => ({ default: m.Sources })));
const Integrations = lazy(() =>
  import('./pages/Integrations').then((m) => ({ default: m.Integrations })),
);
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));

// Public: must be readable without signing in.
const Privacy = lazy(() => import('./pages/Privacy').then((m) => ({ default: m.Privacy })));

// Sign-in pages (only reachable when VITE_AUTH_MODE is not 'off').
const Login = lazy(() => import('./pages/auth/Login').then((m) => ({ default: m.Login })));
const AuthCallback = lazy(() =>
  import('./pages/auth/AuthCallback').then((m) => ({ default: m.AuthCallback })),
);
const ForgotPassword = lazy(() =>
  import('./pages/auth/PasswordPages').then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import('./pages/auth/PasswordPages').then((m) => ({ default: m.ResetPassword })),
);
const VerifyEmail = lazy(() =>
  import('./pages/auth/PasswordPages').then((m) => ({ default: m.VerifyEmail })),
);
const Mfa = lazy(() => import('./pages/auth/Mfa').then((m) => ({ default: m.Mfa })));
const AcceptInvite = lazy(() =>
  import('./pages/auth/AcceptInvite').then((m) => ({ default: m.AcceptInvite })),
);

const authPage = (page: React.ReactNode) => (
  <AuthPagesOnly>
    <Suspense fallback={<FullPageLoader label="Loading" />}>{page}</Suspense>
  </AuthPagesOnly>
);

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
        <Routes>
          <Route path="/privacy" element={<Suspense fallback={<FullPageLoader label="Loading" />}><Privacy /></Suspense>} />
          <Route path="/login" element={authPage(<Login />)} />
          <Route path="/auth/callback" element={authPage(<AuthCallback />)} />
          <Route path="/auth/forgot-password" element={authPage(<ForgotPassword />)} />
          <Route path="/auth/reset-password" element={authPage(<ResetPassword />)} />
          <Route path="/auth/verify-email" element={authPage(<VerifyEmail />)} />
          <Route path="/auth/mfa" element={authPage(<Mfa />)} />
          <Route path="/accept-invite" element={authPage(<AcceptInvite />)} />
          <Route
            element={
              <RequireAuth>
                <AppShell />
              </RequireAuth>
            }
          >
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/comments" element={<Comments />} />
            <Route path="/profiles" element={<Profiles />} />
            <Route path="/profiles/:id" element={<ProfileDetail />} />
            <Route path="/companies" element={<Companies />} />
            <Route path="/companies/:id" element={<CompanyDetail />} />
            <Route path="/research" element={<ResearchQueue />} />
            <Route path="/leads" element={<Leads />} />
            <Route path="/verification" element={<VerificationQueue />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/sources" element={<Sources />} />
            <Route path="/integrations" element={<Integrations />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
