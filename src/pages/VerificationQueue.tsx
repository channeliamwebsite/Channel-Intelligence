import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  HelpCircle,
  History,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { PersonProfile, ProfessionalCategory } from '../types';
import {
  commentService,
  evidenceService,
  socialIdentityService,
  verificationService,
} from '../services';
import { actions, isLive, useActionRunner } from '../services/actions';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { Avatar } from '../components/common/Avatar';
import { IdentityMatchLabel, VerificationLabel } from '../components/common/StatusText';
import { ThreeScoreStrip } from '../components/common/ScoreMetric';
import { EmptyState } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';
import { formatDateTime } from '../utils/formatters';
import { toSafeExternalUrl } from '../utils/url';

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

export const VerificationQueue: React.FC = () => {
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { guard } = usePermissions();
  const { run } = useActionRunner();

  const [tab, setTab] = useState<'queue' | 'history'>('queue');
  const [editingProfile, setEditingProfile] = useState<PersonProfile | null>(null);
  const [editForm, setEditForm] = useState({
    designation: '',
    companyName: '',
    professionalCategory: 'Unknown' as ProfessionalCategory,
    location: '',
  });
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const queue = useMemo(() => {
    void version;
    return verificationService.getQueue();
  }, [version]);

  const history = useMemo(() => {
    void version;
    return verificationService.getHistory();
  }, [version]);

  const handleAction = async (
    profile: PersonProfile,
    action: 'Approved' | 'Rejected' | 'Marked Uncertain' | 'Requested Research',
  ) => {
    if (!guard('verify')) return;
    const note = reviewNotes[profile.id];
    const ok = await run('Review not saved', () => actions.reviewProfile(profile.id, action, note).then(() => true));
    if (!ok) return;
    setReviewNotes((prev) => ({ ...prev, [profile.id]: '' }));
    notify(
      `${action}: ${profile.fullName}`,
      action === 'Approved'
        ? isLive
          ? 'Marked Human Verified. Any lead for this profile is updated.'
          : 'Marked Human Verified and synced to Qualified Leads.'
        : action === 'Requested Research'
          ? 'Enqueued in AI Research Queue for additional evidence.'
          : `Updated verification state and logged to Verification History.`,
      action === 'Approved' ? 'success' : 'info',
    );
  };

  const openEdit = (profile: PersonProfile) => {
    setEditingProfile(profile);
    setEditForm({
      designation: profile.designation,
      companyName: profile.companyName,
      professionalCategory: profile.professionalCategory,
      location: profile.location,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    if (!guard('editProfile')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    if (!editingProfile) return;
    const ok = await run('Profile not saved', () =>
      actions
        .updateProfile(editingProfile.id, {
          designation: editForm.designation.trim() || 'Unknown',
          companyName: editForm.companyName.trim() || 'Unknown',
          professionalCategory: editForm.professionalCategory,
          location: editForm.location.trim() || 'Unknown',
        })
        .then(() => true),
    );
    if (!ok) return;
    notify('Profile updated', `Saved edits for ${editingProfile.fullName}.`, 'success');
    setEditingProfile(null);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Human Verification Queue
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Review AI-inferred designations, companies, and supporting evidence. No profile is ever displayed as Human Verified before explicit analyst approval.
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setTab('queue')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'queue'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pending Review ({queue.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              tab === 'history'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Verification History ({history.length})
          </button>
        </div>
      </div>

      {tab === 'queue' ? (
        queue.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg">
            <EmptyState
              title="Verification queue is clear"
              description="All pending profiles have been reviewed. Visit the Research Queue or Profile Intelligence to review other records."
              actionLabel="View Verification History"
              onAction={() => setTab('history')}
            />
          </div>
        ) : (
          <div className="space-y-4">
            {queue.map((profile) => {
              const evList = evidenceService.getByProfileId(profile.id);
              const comments = commentService.getByProfileId(profile.id);
              const identities = socialIdentityService.getByProfileId(profile.id);

              return (
                <div
                  key={profile.id}
                  className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
                >
                  {/* Top Profile Info */}
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <Avatar name={profile.fullName} src={profile.avatar} size="lg" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/profiles/${profile.id}`}
                            className="text-base font-semibold text-slate-900 hover:text-blue-700"
                          >
                            {profile.fullName}
                          </Link>
                          <VerificationLabel status={profile.verificationStatus} />
                        </div>
                        <div className="text-xs text-slate-700 mt-1">
                          <span className="text-slate-500">AI-Identified:</span>{' '}
                          <strong>{profile.designation}</strong> at{' '}
                          <strong>{profile.companyName}</strong> · {profile.industry} ·{' '}
                          {profile.location}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          Recommended Classification:{' '}
                          <strong className="text-slate-800">
                            {profile.recommendedClassification}
                          </strong>
                          <span className="mx-1.5 text-slate-300">·</span>
                          Linked Social Identities:{' '}
                          {identities.map((sid, idx) => (
                            <span key={sid.id} className="inline-flex items-center gap-1 mr-2">
                              {idx > 0 && '·'}
                              <span className="font-mono text-slate-700">
                                {sid.platform} ({sid.username})
                              </span>
                              <IdentityMatchLabel status={sid.matchStatus} />
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <Link
                      to={`/profiles/${profile.id}`}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
                    >
                      Full Profile &rarr;
                    </Link>
                  </div>

                  {/* Three Independent Scores */}
                  <ThreeScoreStrip
                    professionalScore={profile.professionalScore}
                    opportunityScore={profile.opportunityScore}
                    evidenceConfidence={profile.evidenceConfidence}
                  />

                  {/* Two-Column Evidence & Associated Comments */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                    <div>
                      <div className="text-xs font-semibold text-slate-900 mb-2">
                        Supporting Research Evidence ({evList.length})
                      </div>
                      {evList.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No structured evidence extracted yet. Request additional research before approving.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {evList.slice(0, 3).map((ev) => (
                            <div
                              key={ev.id}
                              className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-slate-900">
                                  {ev.attributeName}: {ev.extractedValue}
                                </span>
                                <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                                  {ev.confidence}%
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 mt-1">
                                {ev.extractedDescription}
                              </p>
                              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                <span>{ev.sourceType}</span>
                                <a
                                  href={toSafeExternalUrl(ev.evidenceUrl)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-blue-600 hover:underline inline-flex items-center gap-1 truncate max-w-[200px]"
                                >
                                  Source URL
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-slate-900 mb-2">
                        Associated Comments ({comments.length})
                      </div>
                      <div className="space-y-2">
                        {comments.slice(0, 2).map((c) => (
                          <Link
                            key={c.id}
                            to={`/comments?commentId=${c.id}`}
                            className="block p-3 bg-slate-50 border border-slate-200 rounded-md text-xs hover:border-slate-300 transition-colors"
                          >
                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <span>
                                {c.platform} · {c.category ?? 'Awaiting AI'}
                              </span>
                              <span className="tabular-nums">{formatDateTime(c.createdAt)}</span>
                            </div>
                            <p className="text-slate-700 mt-1 line-clamp-2">
                              &ldquo;{c.commentText}&rdquo;
                            </p>
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Reviewer Note + 5 Action Buttons */}
                  <div className="pt-3 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <input
                      type="text"
                      value={reviewNotes[profile.id] ?? ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [profile.id]: e.target.value }))
                      }
                      placeholder="Optional verification audit note..."
                      className="flex-1 h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
                    />
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAction(profile, 'Approved')}
                        className="h-9 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(profile)}
                        className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit Info
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAction(profile, 'Marked Uncertain')}
                        className="h-9 px-3 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-medium text-amber-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <HelpCircle className="h-3.5 w-3.5" />
                        Mark Uncertain
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAction(profile, 'Requested Research')}
                        className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Search className="h-3.5 w-3.5" />
                        Request Research
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAction(profile, 'Rejected')}
                        className="h-9 px-3 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Verification History Table */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900">
              Verification Audit History
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-3">Profile</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">New Status</th>
                  <th className="py-2.5 px-3">Reviewer</th>
                  <th className="py-2.5 px-4">Audit Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {history.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(entry.timestamp)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <Link
                        to={`/profiles/${entry.profileId}`}
                        className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                      >
                        {entry.profileName}
                      </Link>
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-800 whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-3 px-3">
                      <VerificationLabel status={entry.newStatus} />
                    </td>
                    <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                      {entry.reviewer}
                    </td>
                    <td className="py-3 px-4 text-slate-600">{entry.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setEditingProfile(null)} />
          <div className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Edit Information · {editingProfile.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProfile(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3 text-xs">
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
                <label className="block text-slate-600 font-medium mb-1">Company</label>
                <input
                  type="text"
                  value={editForm.companyName}
                  onChange={(e) => setEditForm((f) => ({ ...f, companyName: e.target.value }))}
                  className="w-full h-9 px-3 border border-slate-200 rounded-md"
                />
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
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProfile(null)}
                  className="h-9 px-3.5 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                >
                  Save Info
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
