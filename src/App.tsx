import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/common/ToastProvider';
import { AppShell } from './components/layout/AppShell';
import { Dashboard } from './pages/Dashboard';
import { Comments } from './pages/Comments';
import { Profiles } from './pages/Profiles';
import { ProfileDetail } from './pages/ProfileDetail';
import { Companies } from './pages/Companies';
import { CompanyDetail } from './pages/CompanyDetail';
import { ResearchQueue } from './pages/ResearchQueue';
import { Leads } from './pages/Leads';
import { VerificationQueue } from './pages/VerificationQueue';
import { Analytics } from './pages/Analytics';
import { Sources } from './pages/Sources';
import { Integrations } from './pages/Integrations';
import { Settings } from './pages/Settings';

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <Routes>
          <Route element={<AppShell />}>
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
      </ToastProvider>
    </BrowserRouter>
  );
}
