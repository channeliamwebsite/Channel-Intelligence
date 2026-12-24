import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  Check,
  Database,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { CURRENT_ANALYST, TEAM_MEMBERS } from '../data/demoAssets';
import { workspaceService, WorkspaceSettings } from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, isLive, useActionRunner } from '../services/actions';

// Live mode only; lazy so demo builds never load the Supabase client.
const LiveTeamPanel = lazy(() => import('../components/settings/LiveTeamPanel'));
const ErasureListPanel = lazy(() => import('../components/settings/ErasureListPanel'));
import { Avatar } from '../components/common/Avatar';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';

const BACKEND_SERVICES_READY = [
  'socialIdentityService (Cross-platform account separation & manual linking)',
  'personProfileService & evidenceService (Source-backed professional attributes)',
  'commentService & aiAnalysisService (Comment intent & editorial classification)',
  'researchJobService (7-stage selective AI research queue & retry history)',
  'companyService (Multi-executive company intelligence & leadership evidence)',
  'leadService & crmSyncService (Duplicate-guarded CRM transfer approvals)',
  'verificationService (Human audit log & evidence verification)',
  'contentSourceService & analyticsService (Content monitoring & funnel analytics)',
];

export const Settings: React.FC = () => {
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();

  const [form, setForm] = useState<WorkspaceSettings>(() => workspaceService.getSettings());
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    setForm(workspaceService.getSettings());
  }, [version]);

  const handleSave = async (e: React.FormEvent) => {
    if (!guard('manageSettings')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    const current = workspaceService.getSettings();
    const ok = await run('Settings not saved', () => actions.updateSettings(current, form).then(() => true));
    if (!ok) return;
    notify(
      isLive ? 'Workspace governance settings saved.' : 'Workspace governance settings saved locally.',
      undefined,
      'success',
    );
  };

  const handleResetDemo = () => {
    if (!guard('resetDemo')) return;
    actions.resetDemoData();
    setConfirmReset(false);
    notify('Demonstration dataset restored to initial India & MENA seed state.', undefined, 'info');
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Settings</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          {isLive
            ? 'Configure workspace governance thresholds, verification safeguards, and team access.'
            : 'Configure workspace governance thresholds, verification safeguards, team access overview, and local demonstration data reset controls.'}
        </p>
      </div>

      {/* Main Governance Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-slate-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Workspace &amp; Intelligence Thresholds
              </h2>
              <p className="text-xs text-slate-500">
                Control selective AI research eligibility and lead prioritization cutoffs.
              </p>
            </div>
          </div>

          <div className="p-5 space-y-5 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Workspace Name</label>
                <input
                  type="text"
                  value={form.workspaceName}
                  onChange={(e) => setForm((prev) => ({ ...prev, workspaceName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Regional Market Focus
                </label>
                <input
                  type="text"
                  value={form.regionFocus}
                  onChange={(e) => setForm((prev) => ({ ...prev, regionFocus: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-100">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700">
                    Min. Business Relevance for AI Research Queue
                  </label>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {form.minBusinessRelevanceForResearch} / 100
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={90}
                  step={5}
                  value={form.minBusinessRelevanceForResearch}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      minBusinessRelevanceForResearch: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-blue-600"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Comments scoring below this threshold are filtered out and excluded from profile
                  research jobs.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700">
                    Priority A Opportunity Score Cutoff
                  </label>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {form.highPriorityOpportunityThreshold} / 100
                  </span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={95}
                  step={5}
                  value={form.highPriorityOpportunityThreshold}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      highPriorityOpportunityThreshold: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-blue-600"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Evaluated independently from Professional Score and Evidence Confidence.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Governance Safeguards & Notifications */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-slate-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Identity, Verification &amp; CRM Safeguards
              </h2>
              <p className="text-xs text-slate-500">
                Enforce accuracy policies across cross-platform matching and CRM transfers.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer hover:bg-slate-50/50">
              <div>
                <div className="font-medium text-slate-900">
                  Block automatic cross-platform merging by display name
                </div>
                <div className="text-slate-500 mt-0.5">
                  Potential handle matches remain unmerged until an analyst reviews evidence and
                  links identities manually.
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.blockAutoMergeByName}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, blockAutoMergeByName: e.target.checked }))
                }
                className="mt-1 h-4 w-4 accent-blue-600 rounded"
              />
            </label>

            <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer hover:bg-slate-50/50">
              <div>
                <div className="font-medium text-slate-900">
                  Prevent duplicate CRM contact creation
                </div>
                <div className="text-slate-500 mt-0.5">
                  Checks existing Channeliam CRM contact records before approving transfer and
                  offers record linking instead of duplication.
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.blockDuplicateCrmTransfer}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, blockDuplicateCrmTransfer: e.target.checked }))
                }
                className="mt-1 h-4 w-4 accent-blue-600 rounded"
              />
            </label>

            <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer hover:bg-slate-50/50">
              <div>
                <div className="font-medium text-slate-900">
                  Require Human Verification before CRM transfer
                </div>
                <div className="text-slate-500 mt-0.5">
                  Ensures AI-inferred designations and companies are never pushed to CRM without
                  explicit analyst sign-off.
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.requireHumanVerificationBeforeCrm}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    requireHumanVerificationBeforeCrm: e.target.checked,
                  }))
                }
                className="mt-1 h-4 w-4 accent-blue-600 rounded"
              />
            </label>

            <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer hover:bg-slate-50/50">
              <div>
                <div className="font-medium text-slate-900">Daily executive intelligence digest</div>
                <div className="text-slate-500 mt-0.5">
                  Summarize new Priority A leads, pending verifications, and failed research jobs.
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.emailDigestEnabled}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, emailDigestEnabled: e.target.checked }))
                }
                className="mt-1 h-4 w-4 accent-blue-600 rounded"
              />
            </label>

            <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer hover:bg-slate-50/50">
              <div>
                <div className="font-medium text-slate-900">Verification queue alerts</div>
                <div className="text-slate-500 mt-0.5">
                  Notify assigned analysts when high-intent profiles complete AI research.
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.verificationAlertsEnabled}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, verificationAlertsEnabled: e.target.checked }))
                }
                className="mt-1 h-4 w-4 accent-blue-600 rounded"
              />
            </label>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/50 flex justify-end">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-xs font-medium text-white transition-colors"
            >
              <Check className="h-3.5 w-3.5" />
              Save Settings
            </button>
          </div>
        </section>
      </form>

      {/* Two-Column Bottom Section: Team & Phase 2 Architecture */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Team Roster */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Intelligence &amp; Editorial Team
              </h2>
              <p className="text-xs text-slate-500">
                Assigned analysts for verification and lead qualification.
              </p>
            </div>
          </div>
          {isLive ? (
            <Suspense fallback={<div className="px-5 py-4 text-xs text-slate-500">Loading team…</div>}>
              <LiveTeamPanel />
            </Suspense>
          ) : (
          <div className="divide-y divide-slate-100">
            {TEAM_MEMBERS.map((member) => {
              const isCurrent = member === CURRENT_ANALYST.name;
              return (
                <div
                  key={member}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <Avatar
                      name={member}
                      src={isCurrent ? CURRENT_ANALYST.avatar : undefined}
                      size="sm"
                    />
                    <div>
                      <div className="font-medium text-slate-900">{member}</div>
                      <div className="text-[11px] text-slate-500">
                        {isCurrent
                          ? CURRENT_ANALYST.role
                          : 'Audience Intelligence & Partnerships'}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-slate-500">
                    {isCurrent ? 'Active Session' : 'Reviewer'}
                  </span>
                </div>
              );
            })}
          </div>
          )}
        </section>

        {/* Backend Cutover Readiness */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <Database className="h-4 w-4 text-slate-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Phase 2 Backend Cutover Readiness
              </h2>
              <p className="text-xs text-slate-500">
                {isLive
                  ? 'Service interfaces bound to the live Supabase workspace.'
                  : 'Typed frontend service interfaces ready for Supabase PostgreSQL binding.'}
              </p>
            </div>
          </div>
          <div className="p-5 space-y-2.5 text-xs">
            <ul className="space-y-1.5 text-slate-600">
              {BACKEND_SERVICES_READY.map((svc) => (
                <li key={svc} className="flex items-start gap-2">
                  <span className="text-blue-600 font-semibold mt-0.5">·</span>
                  <span>{svc}</span>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100 leading-relaxed">
              {isLive
                ? 'UI components communicate exclusively through service modules. Changes are saved to the workspace database.'
                : 'UI components communicate exclusively through service modules, keeping local demonstration persistence isolated for seamless Phase 2 replacement.'}
            </p>
          </div>
        </section>
      </div>

      {/* Reset Demo Data Control (demo mode only: live data is never reset from the browser) */}
      {isLive && can('erasePerson') && (
        <Suspense fallback={null}>
          <ErasureListPanel />
        </Suspense>
      )}
      {!isLive && (
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Reset Demonstration Data</h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-xl leading-relaxed">
            Restore all comments, social identities, verification decisions, evidence claims,
            research jobs, CRM transfer approvals, and sources back to the initial India &amp; MENA
            demonstration state.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {confirmReset ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-3 py-2 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-red-600 hover:bg-red-700 text-xs font-medium text-white transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Confirm Reset
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Demo Data
            </button>
          )}
        </div>
      </section>
      )}
    </div>
  );
};
