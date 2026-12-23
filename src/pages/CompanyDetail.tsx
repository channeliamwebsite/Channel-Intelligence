import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ExternalLink,
  Globe,
  MapPin,
  Plus,
  Users,
} from 'lucide-react';
import { companyService, contentSourceService } from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, isLive, useActionRunner } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import {
  IdentityMatchLabel,
  PriorityLabel,
  VerificationLabel,
} from '../components/common/StatusText';
import { ScoreCell } from '../components/common/ScoreMetric';
import { EmptyState } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';
import { formatDateTime } from '../utils/formatters';
import { toSafeExternalUrl, UNSAFE_URL_MESSAGE } from '../utils/url';

export const CompanyDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { guard } = usePermissions();
  const { run } = useActionRunner();

  const [researchSummary, setResearchSummary] = useState('');
  const [researchUrl, setResearchUrl] = useState('');

  const company = useMemo(() => {
    void version;
    return id ? companyService.getById(id) : undefined;
  }, [id, version]);

  const sourceMap = useMemo(() => {
    void version;
    return new Map(contentSourceService.listAll().map((s) => [s.id, s]));
  }, [version]);

  if (!company) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg">
        <EmptyState
          title="Company not found"
          description="The requested organization could not be located in Company Intelligence."
          actionLabel="Back to Companies"
          onAction={() => window.history.back()}
        />
      </div>
    );
  }

  const handleAddResearch = async (e: React.FormEvent) => {
    if (!guard('addResearch')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    if (!researchSummary.trim()) return;
    const safeUrl = toSafeExternalUrl(researchUrl);
    if (researchUrl.trim() && !safeUrl) {
      notify('Invalid source URL', UNSAFE_URL_MESSAGE, 'warning');
      return;
    }
    const ok = await run('Research note not saved', () =>
      actions.addCompanyResearch(company.id, researchSummary, safeUrl).then(() => true),
    );
    if (!ok) return;
    setResearchSummary('');
    setResearchUrl('');
    notify('Company research logged', `Added research note for ${company.name}.`, 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Link
          to="/companies"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Company Intelligence
        </Link>
        <span className="text-[11px] text-slate-400">{isLive ? 'Account Intelligence' : 'Account Intelligence · Demo Data'}</span>
      </div>

      {/* Company Overview Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <Avatar name={company.name} size="xl" square />
            <div>
              <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
                {company.name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                <span className="font-medium text-slate-700">{company.industry}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                  {company.location}
                </span>
                <span>·</span>
                <span>{company.employeeRange} employees</span>
                <span>·</span>
                <a
                  href={toSafeExternalUrl(company.website)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  <Globe className="h-3.5 w-3.5" />
                  {company.website.replace(/^https?:\/\//, '')}
                </a>
              </div>
              <p className="mt-3 text-xs text-slate-600 max-w-3xl leading-relaxed">
                {company.description}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 pt-4 lg:pt-0 lg:pl-6">
            <div>
              <div className="text-[11px] text-slate-500">Professionals</div>
              <div className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {company.associatedProfiles.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Interactions</div>
              <div className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {company.totalInteractions}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Active Leads</div>
              <div className="font-mono text-xl font-semibold text-blue-700 tabular-nums mt-0.5">
                {company.relatedLeads.length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          {/* Leadership Profiles (multiple people per company) */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Associated Leadership Profiles ({company.associatedProfiles.length})
                </h3>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Executive</th>
                    <th className="py-2.5 px-3">Designation</th>
                    <th className="py-2.5 px-3 text-right">Prof.</th>
                    <th className="py-2.5 px-3 text-right">Opp.</th>
                    <th className="py-2.5 px-3 text-right">Conf.</th>
                    <th className="py-2.5 px-4">Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {company.associatedProfiles.map((prof) => (
                    <tr key={prof.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <Link
                          to={`/profiles/${prof.id}`}
                          className="flex items-center gap-2.5 group"
                        >
                          <Avatar name={prof.fullName} src={prof.avatar} size="sm" />
                          <span className="font-medium text-slate-900 group-hover:text-blue-700 whitespace-nowrap">
                            {prof.fullName}
                          </span>
                        </Link>
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                        {prof.designation}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <ScoreCell value={prof.professionalScore} tone="professional" />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <ScoreCell value={prof.opportunityScore} tone="opportunity" />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <ScoreCell value={prof.evidenceConfidence} suffix="%" tone="confidence" />
                      </td>
                      <td className="py-3 px-4">
                        <VerificationLabel status={prof.verificationStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Leadership Evidence */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Leadership Evidence ({company.leadershipEvidence.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Provenance records linking executives to this organization
              </p>
            </div>
            <div className="divide-y divide-slate-100">
              {company.leadershipEvidence.map((ev) => (
                <div key={ev.id} className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {ev.executiveName} — <span className="font-normal text-slate-700">{ev.claimedRole}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      <span>{ev.sourceType}</span>
                      <span>·</span>
                      <a
                        href={toSafeExternalUrl(ev.sourceUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:underline inline-flex items-center gap-1"
                      >
                        {ev.sourceUrl}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <span>·</span>
                      <span className="tabular-nums">{formatDateTime(ev.observedAt)}</span>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {ev.confidence}% confidence
                    </span>
                    <VerificationLabel status={ev.verificationStatus} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Related Comments */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Related Audience Comments ({company.relatedComments.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100">
              {company.relatedComments.map((c) => {
                const prof = company.associatedProfiles.find((p) => p.id === c.commenterId);
                const src = sourceMap.get(c.contentSourceId);
                return (
                  <Link
                    key={c.id}
                    to={`/comments?commentId=${c.id}`}
                    className="block p-4 hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        <strong className="text-slate-800">{prof?.fullName}</strong> · {c.platform} · {c.category ?? 'Awaiting AI'}
                      </span>
                      <span className="tabular-nums">{formatDateTime(c.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-800 mt-1.5 leading-relaxed">
                      &ldquo;{c.commentText}&rdquo;
                    </p>
                    {src && (
                      <div className="text-[11px] text-slate-400 mt-1">Source: {src.title}</div>
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        </div>

        {/* Right Column: Lead Opportunities, Social Identities, Research History */}
        <div className="space-y-6">
          {/* Lead Opportunities */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Lead Opportunities ({company.relatedLeads.length})
              </h3>
              <Link to="/leads" className="text-xs font-medium text-blue-600 hover:text-blue-700">
                Open Leads
              </Link>
            </div>
            {company.relatedLeads.length === 0 ? (
              <p className="text-xs text-slate-500">No active leads promoted yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {company.relatedLeads.map((lead) => {
                  const prof = company.associatedProfiles.find((p) => p.id === lead.profileId);
                  return (
                    <div key={lead.id} className="py-3 first:pt-0 last:pb-0 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          to={`/profiles/${lead.profileId}`}
                          className="font-medium text-slate-900 hover:text-blue-700"
                        >
                          {prof?.fullName}
                        </Link>
                        <PriorityLabel priority={lead.priority} />
                      </div>
                      <p className="text-slate-600 mt-0.5">{lead.suggestedChanneliamTrack}</p>
                      <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                        Status: {lead.status} · CRM: {lead.crmSyncStatus}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Associated Social Identities */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Associated Social Profiles ({company.associatedIdentities.length})
            </h3>
            <div className="divide-y divide-slate-100 text-xs">
              {company.associatedIdentities.map((sid) => (
                <div key={sid.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{sid.displayName}</span>
                    <IdentityMatchLabel status={sid.matchStatus} />
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                    {sid.platform} · {sid.username}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Company Research History */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Company Research History
            </h3>
            <form onSubmit={handleAddResearch} className="space-y-2">
              <input
                type="url"
                value={researchUrl}
                onChange={(e) => setResearchUrl(e.target.value)}
                placeholder="Reference URL (optional)"
                className="w-full h-8 px-2.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
              />
              <textarea
                rows={2}
                required
                value={researchSummary}
                onChange={(e) => setResearchSummary(e.target.value)}
                placeholder="Log corporate news, leadership update, or partnership context..."
                className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500 resize-none"
              />
              <button
                type="submit"
                className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Research Log
              </button>
            </form>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
              {company.researchHistory.map((item) => (
                <div key={item.id} className="py-2.5 text-xs">
                  <p className="text-slate-800 leading-relaxed">{item.summary}</p>
                  {item.sourceUrl && (
                    <a
                      href={toSafeExternalUrl(item.sourceUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-blue-600 hover:underline mt-0.5 block truncate"
                    >
                      {item.sourceUrl}
                    </a>
                  )}
                  <div className="text-[11px] text-slate-400 mt-1">
                    {item.recordedBy} · {formatDateTime(item.recordedAt)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
