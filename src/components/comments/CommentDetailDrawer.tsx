import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Link2,
  MessageSquare,
  ThumbsUp,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { Comment } from '../../types';
import {
  aiAnalysisService,
  commentService,
  contentSourceService,
  leadService,
  personProfileService,
  socialIdentityService,
} from '../../services';
import { Avatar } from '../common/Avatar';
import {
  IdentityMatchLabel,
  IntentLabel,
  VerificationLabel,
} from '../common/StatusText';
import { isLive } from '../../services/actions';
import { ThreeScoreStrip } from '../common/ScoreMetric';
import { useToast } from '../common/ToastProvider';
import { usePermissions } from '../../auth/usePermissions';
import { actions, useActionRunner } from '../../services/actions';
import { formatDateTime } from '../../utils/formatters';
import { toSafeExternalUrl } from '../../utils/url';

interface CommentDetailDrawerProps {
  comment: Comment | null;
  onClose: () => void;
  onSelectComment: (comment: Comment) => void;
  onFilterRelated: (socialIdentityId: string, label: string) => void;
}

export const CommentDetailDrawer: React.FC<CommentDetailDrawerProps> = ({
  comment,
  onClose,
  onSelectComment,
  onFilterRelated,
}) => {
  const { notify } = useToast();
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();

  if (!comment) return null;

  const identity = socialIdentityService.getById(comment.socialIdentityId);
  const profile = comment.commenterId
    ? personProfileService.getById(comment.commenterId)
    : undefined;
  const candidateProfile =
    !profile && identity?.candidateProfileId
      ? personProfileService.getById(identity.candidateProfileId)
      : undefined;
  const source = contentSourceService.getById(comment.contentSourceId);
  const relatedComments = commentService.getRelatedComments(comment.id);
  const pendingAi = comment.processingStatus === 'Pending Classification';
  const analysis = isLive && !pendingAi ? aiAnalysisService.getForTarget('comment', comment.id)[0] : undefined;
  const existingLead = profile ? leadService.getByProfileId(profile.id) : undefined;

  const handleToggleRelevant = async (relevant: boolean) => {
    if (!guard('markCommentRelevance')) return;
    const ok = await run('Relevance not changed', () =>
      actions.setCommentRelevance(comment.id, relevant).then(() => true),
    );
    if (!ok) return;
    notify(
      relevant ? 'Comment marked business relevant' : 'Comment marked irrelevant',
      relevant
        ? 'Updated processing status to Reviewed and included in business intelligence.'
        : 'Filtered out from business lead signals.',
      relevant ? 'success' : 'info',
    );
  };

  const handleAddToLeads = async () => {
    if (!guard('manageLeads')) return;
    if (!profile) {
      notify(
        'Identity not yet linked to a profile',
        'Review or manually link the social identity to a consolidated person profile before promoting to leads.',
        'warning',
      );
      return;
    }
    const res = await run('Could not add to leads', () =>
      actions.createOrGetLead(profile.id, comment.suggestedOpportunity),
    );
    if (!res) return;
    const { created } = res;
    notify(
      created ? 'Added to Qualified Leads' : 'Already in Qualified Leads',
      `${profile.fullName} · ${comment.suggestedOpportunity}`,
      created ? 'success' : 'info',
    );
  };

  const handleManualLinkCandidate = async () => {
    if (!guard('linkIdentity')) return;
    if (!identity || !candidateProfile) return;
    const ok = await run('Identity not linked', () =>
      actions
        .linkIdentity(
          identity.id,
          candidateProfile.id,
          'Manually linked',
          'Manually linked from Comment Intelligence drawer after analyst check.',
        )
        .then(() => true),
    );
    if (!ok) return;
    notify(
      'Social identity manually linked',
      `${identity.username} (${identity.platform}) linked to ${candidateProfile.fullName}.`,
      'success',
    );
  };

  const handleErase = async () => {
    if (!guard('erasePerson') || !identity) return;
    const what = profile
      ? `${profile.fullName}'s profile, lead, evidence, linked accounts, comments and the replies to them`
      : `${identity.displayName}'s account, all their comments and the replies to them`;
    if (!window.confirm(`Permanently delete ${what}? This cannot be undone, and later syncs will not import them again.`)) return;
    const ok = await run('Not erased', () => actions.eraseCommenter(identity.id, profile?.id ?? null).then(() => true));
    if (!ok) return;
    onClose();
    notify('Commenter erased', 'Their data was deleted and will not be imported again. Now download a new erasure list in Settings.', 'success');
  };

  const activeSignals = [
    comment.signals.partnershipInterest && 'Partnership Interest',
    comment.signals.sponsorshipInterest && 'Sponsorship Interest',
    comment.signals.eventInterest && 'Event Interest',
    comment.signals.advisoryInterest && 'Advisory Interest',
  ].filter(Boolean) as string[];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/30" onClick={onClose} />
      <aside className="relative z-10 w-full max-w-xl bg-white h-full border-l border-slate-200 shadow-xl flex flex-col">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-slate-700">{comment.platform}</span>
              <span>·</span>
              <span className="capitalize">{comment.interactionType}</span>
              <span>·</span>
              <span className="tabular-nums">{formatDateTime(comment.createdAt)}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 mt-0.5">
              Comment Intelligence Detail
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="Close detail panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Full Comment Text */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-900">Full Comment</span>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 tabular-nums">
                <ThumbsUp className="h-3.5 w-3.5" />
                {comment.likes} likes
              </span>
            </div>
            <p className="text-sm text-slate-800 leading-relaxed bg-slate-50 border border-slate-200 rounded-md p-3.5">
              &ldquo;{comment.commentText}&rdquo;
            </p>
            {comment.removedFromSourceAt && (
              <p className="mt-2 text-xs text-amber-700">
                No longer found on {comment.platform} (checked {formatDateTime(comment.removedFromSourceAt)}).
              </p>
            )}
            {source && (
              <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-500">
                <div className="truncate">
                  <span className="font-medium text-slate-700">{source.sourceType}:</span>{' '}
                  {source.title}
                </div>
                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                  {source.externalContentId}
                </span>
              </div>
            )}
          </div>

          {/* Cross-Platform Identity Section: Social Identity vs Consolidated Person Profile */}
          <div className="border-t border-slate-200 pt-5 space-y-4">
            <div className="text-xs font-semibold text-slate-900">
              Identity Resolution (Social Identity → Consolidated Profile)
            </div>

            {/* Social Identity Record */}
            {identity && (
              <div className="border border-slate-200 rounded-md p-3.5 bg-white">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={identity.displayName} src={identity.avatar} size="md" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {identity.displayName}
                      </div>
                      <div className="text-xs text-slate-500 font-mono truncate">
                        {identity.username}{identity.platformUserId && ` · ID: ${identity.platformUserId}`}
                      </div>
                    </div>
                  </div>
                  <IdentityMatchLabel status={identity.matchStatus} />
                </div>
                {identity.bioSnippet && (
                  <p className="text-xs text-slate-600 mt-2">{identity.bioSnippet}</p>
                )}
                <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Platform: {identity.platform}</span>
                  {identity.publicProfileUrl && (
                    <a
                      href={toSafeExternalUrl(identity.publicProfileUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                    >
                      Public Profile URL
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Consolidated Person Profile */}
            {profile ? (
              <div className="border border-slate-200 rounded-md p-4 bg-slate-50/50 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500">Consolidated Person Profile</div>
                    <Link
                      to={`/profiles/${profile.id}`}
                      onClick={onClose}
                      className="text-sm font-semibold text-slate-900 hover:text-blue-700"
                    >
                      {profile.fullName}
                    </Link>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {profile.designation} · {profile.companyName}
                    </div>
                  </div>
                  <VerificationLabel status={profile.verificationStatus} />
                </div>
                <ThreeScoreStrip
                  professionalScore={profile.professionalScore}
                  opportunityScore={profile.opportunityScore}
                  evidenceConfidence={profile.evidenceConfidence}
                />
              </div>
            ) : candidateProfile ? (
              <div className="border border-amber-200 bg-amber-50/50 rounded-md p-3.5 space-y-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
                  <div className="text-xs text-slate-700 leading-relaxed">
                    <span className="font-semibold text-slate-900">
                      Potential Match Held Unmerged:
                    </span>{' '}
                    Shares display name with{' '}
                    <Link
                      to={`/profiles/${candidateProfile.id}`}
                      onClick={onClose}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      {candidateProfile.fullName}
                    </Link>{' '}
                    ({candidateProfile.designation}, {candidateProfile.companyName}). Channeliam never merges accounts automatically by display name alone.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleManualLinkCandidate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Manually Link to Profile
                  </button>
                  <Link
                    to={`/profiles/${candidateProfile.id}`}
                    onClick={onClose}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                  >
                    Inspect Candidate Profile
                  </Link>
                </div>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-md p-3.5 text-xs text-slate-600">
                This social identity is currently <strong>Unmatched</strong> and not linked to a consolidated executive profile.
              </div>
            )}
          </div>

          {/* AI Classification & Intent Signals */}
          <div className="border-t border-slate-200 pt-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                AI Comment Classification &amp; Signals
              </span>
              <span className="text-[11px] text-slate-400">{isLive ? 'AI Inferred' : 'AI Inferred · Demo'}</span>
            </div>

            {pendingAi && (
              <p className="text-xs text-slate-600 border border-slate-200 rounded-md p-3.5">
                Not classified yet. Start AI classification on the Sources page.
              </p>
            )}
            {analysis && (
              <div className="text-xs text-slate-700 border border-slate-200 rounded-md p-3.5 space-y-1">
                <p>{analysis.summary}</p>
                <p className="text-[11px] text-slate-500">
                  AI suggestion, not a verified fact · {analysis.confidence}% confidence · {analysis.modelLabel} · {formatDateTime(analysis.analyzedAt)}
                </p>
                {analysis.extractedSignals.length > 0 && (
                  <p><span className="text-slate-500">Possible lead indicators: </span>{analysis.extractedSignals.join(' · ')}</p>
                )}
              </div>
            )}

            {!pendingAi && (<>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-slate-500">AI Category</div>
                <div className="font-medium text-slate-900 mt-0.5">{comment.category}</div>
              </div>
              <div>
                <div className="text-slate-500">Sentiment</div>
                <div className="font-medium text-slate-900 mt-0.5">{comment.sentiment}</div>
              </div>
              <div>
                <div className="text-slate-500">Business Intent</div>
                <div className="mt-0.5">
                  <IntentLabel intent={comment.businessIntent} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">Industry Classification</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {comment.industryClassification}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Business Relevance Score</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {comment.relevanceScore}/100
                </div>
              </div>
              <div>
                <div className="text-slate-500">Editorial Relevance</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {comment.signals.editorialRelevance}/100
                </div>
              </div>
            </div>

            <div className="pt-2 space-y-2 text-xs">
              <div>
                <span className="text-slate-500">Detected Interest Signals: </span>
                <span className="font-medium text-slate-800">
                  {activeSignals.length > 0 ? activeSignals.join(' · ') : 'General / Informational'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Industry Keywords: </span>
                <span className="text-slate-800">
                  {comment.industryKeywords.length > 0
                    ? comment.industryKeywords.join(' · ')
                    : 'None extracted'}
                </span>
              </div>
              {comment.suggestedOpportunity && (
                <div className="bg-blue-50/60 border border-blue-100 rounded-md p-3">
                  <div className="text-[11px] font-semibold text-blue-800">
                    Suggested Channeliam Opportunity
                  </div>
                  <div className="text-xs text-slate-800 mt-0.5">
                    {comment.suggestedOpportunity}
                  </div>
                </div>
              )}
            </div>
            </>)}
          </div>

          {/* Related Comments */}
          <div className="border-t border-slate-200 pt-5">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold text-slate-900">
                Related Comments ({relatedComments.length})
              </span>
              {identity && (
                <button
                  type="button"
                  onClick={() => {
                    onFilterRelated(identity.id, identity.displayName);
                    onClose();
                  }}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700"
                >
                  Filter Table to Commenter
                </button>
              )}
            </div>
            {relatedComments.length === 0 ? (
              <p className="text-xs text-slate-500">
                No other recorded interactions from this commenter or thread.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                {relatedComments.map((rel) => (
                  <button
                    key={rel.id}
                    type="button"
                    onClick={() => onSelectComment(rel)}
                    className="w-full text-left p-3 hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {rel.platform} · {rel.category ?? 'Awaiting AI'}
                      </span>
                      <span className="tabular-nums">{formatDateTime(rel.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-800 mt-1 line-clamp-2">{rel.commentText}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {isLive && identity && can('erasePerson') && (
            <div className="border-t border-slate-200 pt-5 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-500">If this person asks for their data to be deleted, erase it here.</p>
              <button
                type="button"
                disabled={pending}
                onClick={() => void handleErase()}
                className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-white border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
              >
                Erase commenter
              </button>
            </div>
          )}
        </div>

        {/* Drawer Action Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2 justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {profile && (
              <Link
                to={`/profiles/${profile.id}`}
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <UserCheck className="h-3.5 w-3.5" />
                View Profile
              </Link>
            )}
            <button
              type="button"
              onClick={handleAddToLeads}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {existingLead ? 'In Qualified Leads' : 'Add to Leads'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            {!pendingAi && (<>
            <button
              type="button"
              onClick={() => handleToggleRelevant(true)}
              className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                comment.isBusinessRelevant
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Relevant
            </button>
            <button
              type="button"
              onClick={() => handleToggleRelevant(false)}
              className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                !comment.isBusinessRelevant
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <XCircle className="h-3.5 w-3.5" />
              Irrelevant
            </button>
            </>)}
            {identity && (
              <button
                type="button"
                onClick={() => {
                  onFilterRelated(identity.id, identity.displayName);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                title="View Related Comments"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Related
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
