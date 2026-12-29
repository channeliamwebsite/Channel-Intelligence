import React, { Suspense, lazy, useMemo } from 'react';
import {
  Clock,
  Cpu,
  Database,
  Globe,
  Info,
  KeyRound,
  ShieldAlert,
} from 'lucide-react';
import { workspaceService } from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { isLive } from '../services/actions';
import { IntegrationItem, IntegrationStatus } from '../types';
import { IntegrationStatusLabel } from '../components/common/StatusText';
import { formatDateTime } from '../utils/formatters';

// Loaded only in live mode, so demo builds never fetch it.
const ConnectionCards = lazy(() => import('../components/youtube/ConnectionCards'));
const MetaCards = lazy(() => import('../components/meta/MetaCards'));
/** Shown by the two components above in live mode, with their real controls. */
const LIVE_CARDS = ['int-youtube', 'int-gemini', 'int-facebook', 'int-instagram'];

const SUPPORTED_STATES: { status: IntegrationStatus; meaning: string }[] = [
  {
    status: 'Not Configured',
    meaning: 'Backend connector exists in architecture but has no server-side credentials provisioned yet.',
  },
  {
    status: 'Connected',
    meaning: 'Live server-side connector authenticated and passing scheduled health checks.',
  },
  {
    status: 'Permission Required',
    meaning: 'OAuth account linked, but required Page, Channel, or Ad scopes have not been granted.',
  },
  {
    status: 'App Review Required',
    meaning: 'Platform policy requires Meta/Platform App Review approval before production comment access.',
  },
  {
    status: 'Unsupported',
    meaning: 'Endpoint or metadata field is restricted by the social platform and excluded from collection.',
  },
  {
    status: 'Token Expired',
    meaning: 'Server-side access token expired and requires administrator re-authorization.',
  },
  {
    status: 'Error',
    meaning: 'Last synchronization encountered a quota, webhook, or upstream API failure.',
  },
];

export const Integrations: React.FC = () => {
  const version = useRepositoryVersion();

  const integrations = useMemo(() => {
    void version;
    const all = workspaceService.getIntegrations();
    return isLive ? all.filter((i) => !LIVE_CARDS.includes(i.id)) : all;
  }, [version]);

  const categoryIcon = (category: IntegrationItem['category']) => {
    switch (category) {
      case 'Social Ingestion':
        return <Globe className="h-4 w-4 text-slate-500" />;
      case 'Database & Backend':
        return <Database className="h-4 w-4 text-slate-500" />;
      case 'AI Intelligence':
        return <Cpu className="h-4 w-4 text-slate-500" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Integrations</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          {isLive
            ? 'Connect Channeliam’s YouTube channel, Facebook Page and Instagram account, and check the services behind this workspace.'
            : 'Phase 2 backend connector readiness for YouTube Data API, Meta Graph APIs, Supabase PostgreSQL, and server-side AI intelligence models.'}
        </p>
      </div>

      {/* Explicit Frontend Phase Safeguard Notice */}
      <div className="flex items-start gap-3 px-4 py-3.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600">
        <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-1 leading-relaxed">
          <p className="font-semibold text-slate-900">
            {isLive
              ? 'Live workspace — statuses below are real'
              : 'Backend Integration Pending — Zero Fake Connections Enabled'}
          </p>
          <p>
            {isLive
              ? 'All connections run in secure backend functions. API keys and access tokens stay on the server: they are never shown or stored in the browser. Meta Ads is not available.'
              : 'This phase delivers the complete Channeliam Audience Intelligence frontend using clearly labeled demonstration data. No external APIs are queried from the browser, no API keys are requested or stored in frontend code, and no integrations are falsely marked as Connected.'}
          </p>
        </div>
      </div>

      {/* Integration Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {isLive && (
          <Suspense fallback={null}>
            <ConnectionCards />
            <MetaCards />
          </Suspense>
        )}
        {integrations.map((item) => (
          <section
            key={item.id}
            className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              {/* Top Row */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
                    {categoryIcon(item.category)}
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{item.name}</h2>
                    <div className="text-[11px] text-slate-500">{item.category}</div>
                  </div>
                </div>
                <IntegrationStatusLabel status={item.status} />
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>

              {/* Required Permissions */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  <KeyRound className="h-3 w-3" />
                  Required Permissions / Scopes
                </div>
                <ul className="space-y-1">
                  {item.requiredPermissions.map((perm) => (
                    <li
                      key={perm}
                      className="text-xs text-slate-700 font-mono flex items-center gap-2"
                    >
                      <span className="text-slate-300">·</span>
                      <span>{perm}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Footer Metadata */}
            <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
              <div>
                <span className="text-slate-500 font-medium">Configuration Status: </span>
                <span className="text-slate-800">{item.configurationStatus}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  Last Successful Sync:{' '}
                  <strong className="font-medium text-slate-700">
                    {item.lastSyncedAt ? formatDateTime(item.lastSyncedAt) : isLive ? 'Never' : 'Never — Demo Phase'}
                  </strong>
                </span>
                {(!isLive || item.status !== 'Connected') && (
                  <span className="font-medium text-slate-600">{isLive ? 'Not available yet' : 'Backend Integration Pending'}</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">{item.phaseNote}</p>
            </div>
          </section>
        ))}
      </div>

      {/* Supported Integration State Model Reference */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
          <Info className="h-4 w-4 text-slate-500" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Integration State Governance Reference
            </h2>
            <p className="text-xs text-slate-500">
              Standardized connector health states enforced when Phase 2 backend workers are attached.
            </p>
          </div>
        </div>
        <div className="divide-y divide-slate-100">
          {SUPPORTED_STATES.map((row) => (
            <div
              key={row.status}
              className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-6 text-xs"
            >
              <div className="w-44 shrink-0">
                <IntegrationStatusLabel status={row.status} />
              </div>
              <div className="text-slate-600">{row.meaning}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
