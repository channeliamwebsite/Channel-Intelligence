import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  Unlink,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { Industry, ProfessionalCategory } from '../types';
import {
  commentService,
  contentSourceService,
  evidenceService,
  leadService,
  personProfileService,
  socialIdentityService,
} from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, isLive, useActionRunner } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import {
  IdentityMatchLabel,
  PriorityLabel,
  VerificationLabel,
} from '../components/common/StatusText';
import { ThreeScoreStrip } from '../components/common/ScoreMetric';
import { EmptyState } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';
import { formatDate, formatDateTime } from '../utils/formatters';
import { toSafeExternalUrl, UNSAFE_URL_MESSAGE } from '../utils/url';

const CATEGORIES: ProfessionalCategory[] = [
  'CEO',
  'Managing Director',
  'Founder',
  'Co-founder',
  'Entrepreneur',
  'Business Owner',
  'Investor',
  'Chairman',
  'Director',
  'CTO',
  'CFO',
  'COO',
  'CXO',
  'Vice President',
  'General Manager',
  'Senior Executive',
  'Consultant',
  'Industry Expert',
  'Other',
  'Unknown',
];

const INDUSTRIES: Industry[] = [
  'Technology',
  'Finance',
  'Healthcare',
  'Education',
  'Manufacturing',
  'Media',
  'Retail',
  'Energy & Logistics',
  'Real Estate',
  'Other',
  'Unknown',
];

const RESEARCH_SOURCE_TYPES = [
  'Public social profile information',
  'Company websites',
  'Company leadership pages',
  'Public professional directories',
  'User-supplied URLs',
];

export const ProfileDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { guard } = usePermissions();
  const { run, pending } = useActionRunner();

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [researchUrl, setResearchUrl] = useState('');
  const [researchNote, setResearchNote] = useState('');
  const [runningResearch, setRunningResearch] = useState(false);

  const profile = useMemo(() => {
    void version;
    return id ? personProfileService.getById(id) : undefined;
  }, [id, version]);

  const [editForm, setEditForm] = useState({
    fullName: '',
    designation: '',
    professionalCategory: 'Unknown' as ProfessionalCategory,
    companyName: '',
    industry: 'Unknown' as Industry,
    location: '',
    website: '',
  });

  const linkedIdentities = useMemo(() => {
    void version;
    return id ? socialIdentityService.getByProfileId(id) : [];
  }, [id, version]);

  const potentialIdentities = useMemo(() => {
    void version;
    return id ? socialIdentityService.getPotentialMatchesForProfile(id) : [];
  }, [id, version]);

  const evidenceList = useMemo(() => {
    void version;
    return id ? evidenceService.getByProfileId(id) : [];
  }, [id, version]);

  const relatedComments = useMemo(() => {
    void version;
    return id ? commentService.getByProfileId(id) : [];
  }, [id, version]);

  const existingLead = useMemo(() => {
    void version;
    return id ? leadService.getByProfileId(id) : undefined;
  }, [id, version]);

  const sourcesMap = useMemo(() => {
    void version;
    return new Map(contentSourceService.listAll().map((s) => [s.id, s]));
  }, [version]);

  if (!profile) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg">
        <EmptyState
          title="Profile not found"
          description="The requested professional profile could not be located in the current workspace."
          actionLabel="Back to Profile Intelligence"
          onAction={() => window.history.back()}
        />
      </div>
    );
  }

  const openEditModal = () => {
    setEditForm({
      fullName: profile.fullName,
      designation: profile.designation,
      professionalCategory: profile.professionalCategory,
      companyName: profile.companyName,
      industry: profile.industry,
      location: profile.location,
      website: profile.website ?? '',
    });
    setEditModalOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    if (!guard('editProfile')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    const safeWebsite = toSafeExternalUrl(editForm.website);
    if (editForm.website.trim() && !safeWebsite) {
      notify('Invalid website', UNSAFE_URL_MESSAGE, 'warning');
      return;
    }
    const ok = await run('Profile not saved', () =>
      actions
        .updateProfile(profile.id, {
          fullName: editForm.fullName.trim() || profile.fullName,
          designation: editForm.designation.trim() || 'Unknown',
          professionalCategory: editForm.professionalCategory,
          companyName: editForm.companyName.trim() || 'Unknown',
          industry: editForm.industry,
          location: editForm.location.trim() || 'Unknown',
          website: safeWebsite,
        })
        .then(() => true),
    );
    if (!ok) return;
    setEditModalOpen(false);
    notify('Profile updated', `Saved changes to ${editForm.fullName}.`, 'success');
  };

  const handleVerifyProfile = async () => {
    if (!guard('verify')) return;
    const ok = await run('Verification failed', () =>
      actions
        .reviewProfile(
          profile.id,
          'Approved',
          'Human verified directly from Profile Detail workspace after inspecting evidence.',
        )
        .then(() => true),
    );
    if (!ok) return;
    notify(
      'Profile marked Human Verified',
      `${profile.fullName} and pending evidence claims approved.`,
      'success',
    );
  };

  const handleMarkNotRelevant = async () => {
    if (!guard('editProfile')) return;
    const ok = await run('Profile not updated', () =>
      actions.updateProfile(profile.id, { isBusinessRelevant: false, leadPriority: 'D' }).then(() => true),
    );
    if (!ok) return;
    notify(
      'Marked as Not Relevant',
      `${profile.fullName} excluded from active commercial lead priorities.`,
      'info',
    );
  };

  const handleAddToLeads = async () => {
    if (!guard('manageLeads')) return;
    const res = await run('Could not add to leads', () => actions.createOrGetLead(profile.id));
    if (!res) return;
    const { created } = res;
    notify(
      created ? 'Added to Qualified Leads' : 'Already in Qualified Leads',
      `${profile.fullName} is tracked in Lead Qualification.`,
      created ? 'success' : 'info',
    );
  };

  const handleAddResearchNote = async (e: React.FormEvent) => {
    if (!guard('addResearch')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    if (!researchNote.trim()) return;
    const safeUrl = toSafeExternalUrl(researchUrl);
    if (researchUrl.trim() && !safeUrl) {
      notify('Invalid evidence URL', UNSAFE_URL_MESSAGE, 'warning');
      return;
    }
    const ok = await run('Research note not saved', () =>
      actions.addProfileResearchNote(profile.id, researchNote, safeUrl).then(() => true),
    );
    if (!ok) return;
    setResearchNote('');
    setResearchUrl('');
    notify(
      'Research note saved',
      researchUrl.trim()
        ? 'Added note and recorded user-supplied evidence URL awaiting review.'
        : 'Saved analyst research note to profile.',
      'success',
    );
  };

  const handleRunProfileResearch = async () => {
    if (!guard('runResearch')) return;
    setRunningResearch(true);
    if (!isLive) await new Promise((resolve) => window.setTimeout(resolve, 650));
    const res = await run('Research not started', () => actions.requestProfileResearch(profile.id));
    setRunningResearch(false);
    if (!res) return;
    if (res.kind === 'simulated') {
      notify(
        'Simulated demo research completed',
        `Added AI-inferred evidence (${res.evidence.confidence}% confidence) awaiting human review. No external websites were scraped in this frontend demo.`,
        'info',
      );
    } else {
      notify(
        'Research job queued',
        'The job is in the Research Queue. Automated research runs once the research worker is enabled; no evidence is generated in the browser.',
        'info',
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb Return */}
      <div className="flex items-center justify-between gap-4">
        <Link
          to="/profiles"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Profile Intelligence
        </Link>
        <span className="text-[11px] text-slate-400">
          {isLive ? 'Consolidated Profile' : 'Consolidated Profile · Demo Dataset'}
        </span>
      </div>

      {/* Profile Header Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <Avatar name={profile.fullName} src={profile.avatar} size="xl" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
                  {profile.fullName}
                </h2>
                <VerificationLabel status={profile.verificationStatus} />
              </div>
              <div className="mt-1 text-sm text-slate-700">
                <span className="font-medium">{profile.designation}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                {profile.companyId ? (
                  <Link
                    to={`/companies/${profile.companyId}`}
                    className="text-blue-700 hover:underline font-medium inline-flex items-center gap-1"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    {profile.companyName}
                  </Link>
                ) : (
                  <span>{profile.companyName}</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>{profile.industry}</span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                  {profile.location}
                </span>
                {profile.website && (
                  <a
                    href={toSafeExternalUrl(profile.website)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                  >
                    <Globe className="h-3.5 w-3.5" />
                    {profile.website.replace(/^https?:\/\//, '')}
                  </a>
                )}
                {profile.socialLinks.map((link) => (
                  <a
                    key={link.url}
                    href={toSafeExternalUrl(link.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700"
                  >
                    {link.platform}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {profile.verificationStatus !== 'human_verified' && (
              <button
                type="button"
                onClick={handleVerifyProfile}
                className="h-9 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Verify Profile
              </button>
            )}
            <button
              type="button"
              onClick={openEditModal}
              className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Profile
            </button>
            <button
              type="button"
              onClick={handleAddToLeads}
              className="h-9 px-3.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {existingLead ? 'In Qualified Leads' : 'Add to Qualified Leads'}
            </button>
            <button
              type="button"
              onClick={handleMarkNotRelevant}
              className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <XCircle className="h-3.5 w-3.5" />
              Mark Not Relevant
            </button>
          </div>
        </div>

        {/* Three Independent Intelligence Measures */}
        <ThreeScoreStrip
          professionalScore={profile.professionalScore}
          opportunityScore={profile.opportunityScore}
          evidenceConfidence={profile.evidenceConfidence}
        />
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left 2 Columns: Overview, Cross-Platform Identities, Evidence Engine, Interactions */}
        <div className="xl:col-span-2 space-y-6">
          {/* Profile Overview */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-4">Profile Overview</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
              <div>
                <div className="text-slate-500">Full Name</div>
                <div className="font-medium text-slate-900 mt-0.5">{profile.fullName}</div>
              </div>
              <div>
                <div className="text-slate-500">Professional Category</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {profile.professionalCategory}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Designation</div>
                <div className="font-medium text-slate-900 mt-0.5">{profile.designation}</div>
              </div>
              <div>
                <div className="text-slate-500">Company</div>
                <div className="font-medium text-slate-900 mt-0.5">{profile.companyName}</div>
              </div>
              <div>
                <div className="text-slate-500">Industry</div>
                <div className="font-medium text-slate-900 mt-0.5">{profile.industry}</div>
              </div>
              <div>
                <div className="text-slate-500">Business Location</div>
                <div className="font-medium text-slate-900 mt-0.5">{profile.location}</div>
              </div>
              <div>
                <div className="text-slate-500">Social Platforms</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {profile.platforms.join(' · ')}
                </div>
              </div>
              <div>
                <div className="text-slate-500">First Interaction</div>
                <div className="font-mono text-slate-800 tabular-nums mt-0.5">
                  {formatDate(profile.firstInteraction)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Latest Interaction</div>
                <div className="font-mono text-slate-800 tabular-nums mt-0.5">
                  {formatDate(profile.latestInteraction)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Total Comments</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {relatedComments.length}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Lead Priority</div>
                <div className="mt-0.5">
                  <PriorityLabel priority={profile.leadPriority} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">Verification Audit</div>
                <div className="text-slate-700 mt-0.5">
                  {profile.verifiedBy
                    ? `${profile.verifiedBy} · ${formatDate(profile.verifiedAt ?? '')}`
                    : 'Not yet human-verified'}
                </div>
              </div>
            </div>
          </section>

          {/* Cross-Platform Social Identities */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Cross-Platform Social Identities ({linkedIdentities.length} linked)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  One person may hold multiple social accounts. Accounts are never merged automatically by display name alone.
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
              {linkedIdentities.map((sid) => (
                <div
                  key={sid.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {sid.platform}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-xs text-slate-700">{sid.username}</span>
                      <span className="text-slate-300">·</span>
                      <IdentityMatchLabel status={sid.matchStatus} />
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 font-mono">
                      Platform ID: {sid.platformUserId} · Display: {sid.displayName} ·{' '}
                      {sid.interactionCount} interactions
                    </div>
                    {sid.matchNote && (
                      <div className="text-[11px] text-slate-500 mt-0.5">{sid.matchNote}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={toSafeExternalUrl(sid.publicProfileUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 rounded border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      Profile URL
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    {linkedIdentities.length > 1 && (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={async () => {
                          if (!guard('linkIdentity')) return;
                          const ok = await run('Identity not unlinked', () =>
                            actions.unlinkIdentity(sid.id).then(() => true),
                          );
                          if (!ok) return;
                          notify(
                            'Social identity unlinked',
                            `${sid.username} separated as Unmatched.`,
                            'info',
                          );
                        }}
                        className="px-2.5 py-1.5 rounded border border-slate-200 text-xs text-slate-600 hover:text-red-700 hover:border-red-200 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Unlink className="h-3 w-3" />
                        Unlink
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {potentialIdentities.length > 0 && (
              <div className="border border-amber-200 bg-amber-50/40 rounded-md p-4 space-y-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Potential Unmerged Identities ({potentialIdentities.length})
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Held separate because display-name similarity alone does not prove identical ownership. Review before manually linking.
                    </p>
                  </div>
                </div>
                {potentialIdentities.map((pot) => (
                  <div
                    key={pot.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-amber-200/70"
                  >
                    <div className="text-xs">
                      <span className="font-medium text-slate-900">
                        {pot.platform} · {pot.username}
                      </span>{' '}
                      <span className="text-slate-500">({pot.displayName})</span>
                      {pot.matchNote && (
                        <div className="text-[11px] text-slate-600 mt-0.5">{pot.matchNote}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={async () => {
                        if (!guard('linkIdentity')) return;
                        const ok = await run('Identity not linked', () =>
                          actions.linkIdentity(pot.id, profile.id, 'Manually linked').then(() => true),
                        );
                        if (!ok) return;
                        notify(
                          'Identity manually linked',
                          `${pot.username} is now linked to ${profile.fullName}.`,
                          'success',
                        );
                      }}
                      className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-center"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Manually Link
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Professional Evidence Engine */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Professional Evidence Engine
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Strict separation between Human-Verified Facts and AI-Inferred Attributes. Unconfirmed titles are never invented.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {evidenceList.length} evidence records
              </span>
            </div>

            {evidenceList.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                {isLive
                  ? 'No extracted professional evidence on record yet. Add a research URL or queue profile research to investigate.'
                  : 'No extracted professional evidence on record yet. Add a research URL or run simulated demo research to investigate.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {evidenceList.map((ev) => (
                  <div key={ev.id} className="p-4 hover:bg-slate-50/50 transition-colors">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900">{ev.attributeName}:</span>
                          <span className="text-slate-800 font-medium">{ev.extractedValue}</span>
                          <span className="text-slate-300">·</span>
                          <span
                            className={`text-[11px] font-medium ${
                              ev.origin === 'human_verified'
                                ? 'text-emerald-700'
                                : ev.origin === 'user_supplied'
                                  ? 'text-blue-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {ev.origin === 'human_verified'
                              ? 'Verified Fact'
                              : ev.origin === 'user_supplied'
                                ? 'User-Supplied Reference'
                                : 'AI Inference'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          {ev.extractedDescription}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span>Source: {ev.sourceType}</span>
                          <span>·</span>
                          <a
                            href={toSafeExternalUrl(ev.evidenceUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-600 hover:underline inline-flex items-center gap-1"
                          >
                            {ev.evidenceUrl}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <span>·</span>
                          <span className="tabular-nums">
                            Researched {formatDateTime(ev.researchTimestamp)}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {ev.confidence}% confidence
                        </span>
                        <VerificationLabel status={ev.verificationStatus} />
                        {ev.verificationStatus !== 'human_verified' && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={async () => {
                              if (!guard('verify')) return;
                              const ok = await run('Evidence not verified', () =>
                                actions.verifyEvidence(ev.id, 'human_verified').then(() => true),
                              );
                              if (!ok) return;
                              notify('Evidence verified', `${ev.attributeName} marked Human Verified.`, 'success');
                            }}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-800"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Approve Fact
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Related Comments */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Associated Social Interactions ({relatedComments.length})
              </h3>
              <Link
                to={`/comments`}
                className="text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                Open Comment Intelligence
              </Link>
            </div>
            {relatedComments.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">No linked comments recorded.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {relatedComments.map((c) => {
                  const src = sourcesMap.get(c.contentSourceId);
                  return (
                    <Link
                      key={c.id}
                      to={`/comments?commentId=${c.id}`}
                      className="block p-4 hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>
                          <strong className="text-slate-700">{c.platform}</strong> · {c.category ?? 'Awaiting AI'} ·{' '}
                          Intent: {c.businessIntent ?? '—'}
                        </span>
                        <span className="tabular-nums">{formatDateTime(c.createdAt)}</span>
                      </div>
                      <p className="text-xs text-slate-800 mt-1.5 leading-relaxed">
                        &ldquo;{c.commentText}&rdquo;
                      </p>
                      {src && (
                        <div className="text-[11px] text-slate-400 mt-1">
                          Source: {src.title}
                        </div>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Intelligence Summary + Assisted Profile Research */}
        <div className="space-y-6">
          {/* Profile Intelligence Summary */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Profile Intelligence Summary
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <div className="text-slate-500">Professional Relevance</div>
                <p className="text-slate-800 mt-0.5 leading-relaxed">
                  {profile.intelligenceSummary.professionalRelevance}
                </p>
              </div>
              <div>
                <div className="text-slate-500">Business Relevance</div>
                <p className="text-slate-800 mt-0.5 leading-relaxed">
                  {profile.intelligenceSummary.businessRelevance}
                </p>
              </div>
              <div>
                <div className="text-slate-500">Potential Channeliam Opportunities</div>
                <ul className="mt-1 space-y-1 text-slate-800 list-disc list-inside">
                  {profile.intelligenceSummary.potentialOpportunities.map((opp) => (
                    <li key={opp}>{opp}</li>
                  ))}
                </ul>
              </div>
              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-3">
                <div>
                  <div className="text-slate-500">Recommended Follow-Up</div>
                  <div className="font-medium text-blue-700 mt-0.5">
                    {profile.intelligenceSummary.recommendedFollowUp}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Evidence Quality</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {profile.intelligenceSummary.evidenceQuality}
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100">
                <div className="text-slate-500">AI Confidence Note</div>
                <p className="text-slate-600 mt-0.5 leading-relaxed">
                  {profile.intelligenceSummary.aiConfidenceNote}
                </p>
              </div>
            </div>
          </section>

          {/* Assisted Profile Research */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Assisted Profile Research
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {isLive
                  ? 'Queues a research job for this profile. Evidence appears here for human review once the research worker has run.'
                  : 'Frontend demonstration workflow. Simulated runs generate clearly labelled demo evidence without accessing live external websites.'}
              </p>
            </div>

            <button
              type="button"
              disabled={runningResearch}
              onClick={handleRunProfileResearch}
              className="w-full h-9 px-3.5 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-xs font-medium text-white inline-flex items-center justify-center gap-2 transition-colors"
            >
              {runningResearch ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {isLive ? 'Queuing Research Job...' : 'Running Simulated Demo Research...'}
                </>
              ) : (
                <>
                  <Search className="h-3.5 w-3.5" />
                  {isLive ? 'Queue Profile Research' : 'Run Profile Research (Demo Simulation)'}
                </>
              )}
            </button>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                Configured Research Sources
              </div>
              <ul className="space-y-1 text-xs text-slate-600">
                {RESEARCH_SOURCE_TYPES.map((s) => (
                  <li key={s} className="flex items-center gap-2">
                    <span className="h-1 w-1 rounded-full bg-slate-400" />
                    {s}
                  </li>
                ))}
              </ul>
            </div>

            {/* Add User-Supplied Research URL & Notes */}
            <form onSubmit={handleAddResearchNote} className="border-t border-slate-100 pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-900">
                Add Research URL &amp; Notes
              </div>
              <input
                type="url"
                value={researchUrl}
                onChange={(e) => setResearchUrl(e.target.value)}
                placeholder="https://company-website.example/leadership (optional)"
                className="w-full h-8 px-2.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
              />
              <textarea
                rows={3}
                required
                value={researchNote}
                onChange={(e) => setResearchNote(e.target.value)}
                placeholder="Record analyst findings, verified leadership page details, or follow-up context..."
                className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500 resize-none"
              />
              <button
                type="submit"
                className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Research Entry
              </button>
            </form>

            {profile.researchNotes.length > 0 && (
              <div className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-500">
                  Analyst Research Log ({profile.researchNotes.length})
                </div>
                {profile.researchNotes.map((rn) => (
                  <div key={rn.id} className="text-xs bg-slate-50 border border-slate-200 rounded-md p-2.5">
                    <p className="text-slate-800 leading-relaxed">{rn.note}</p>
                    {rn.url && (
                      <a
                        href={toSafeExternalUrl(rn.url)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-blue-600 hover:underline mt-1 block truncate"
                      >
                        {rn.url}
                      </a>
                    )}
                    <div className="text-[11px] text-slate-400 mt-1">
                      {rn.addedBy} · {formatDateTime(rn.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Edit Profile Modal */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setEditModalOpen(false)} />
          <div className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Edit Professional Profile</h3>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editForm.fullName}
                    onChange={(e) => setEditForm((f) => ({ ...f, fullName: e.target.value }))}
                    className="w-full h-9 px-3 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Classification</label>
                  <select
                    value={editForm.professionalCategory}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        professionalCategory: e.target.value as ProfessionalCategory,
                      }))
                    }
                    className="w-full h-9 px-2.5 border border-slate-200 rounded-md bg-white"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Designation</label>
                  <input
                    type="text"
                    value={editForm.designation}
                    onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))}
                    className="w-full h-9 px-3 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Company</label>
                  <input
                    type="text"
                    value={editForm.companyName}
                    onChange={(e) => setEditForm((f) => ({ ...f, companyName: e.target.value }))}
                    className="w-full h-9 px-3 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Industry</label>
                  <select
                    value={editForm.industry}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, industry: e.target.value as Industry }))
                    }
                    className="w-full h-9 px-2.5 border border-slate-200 rounded-md bg-white"
                  >
                    {INDUSTRIES.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Location</label>
                  <input
                    type="text"
                    value={editForm.location}
                    onChange={(e) => setEditForm((f) => ({ ...f, location: e.target.value }))}
                    className="w-full h-9 px-3 border border-slate-200 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">Website</label>
                <input
                  type="url"
                  value={editForm.website}
                  onChange={(e) => setEditForm((f) => ({ ...f, website: e.target.value }))}
                  placeholder="https://"
                  className="w-full h-9 px-3 border border-slate-200 rounded-md"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="h-9 px-3.5 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
