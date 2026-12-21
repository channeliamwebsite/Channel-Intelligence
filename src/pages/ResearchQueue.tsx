import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Play,
  RotateCw,
  ShieldCheck,
} from 'lucide-react';
import { ResearchJobStatus } from '../types';
import {
  commentService,
  personProfileService,
  researchJobService,
  socialIdentityService,
} from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, isLive, useActionRunner } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import { ResearchStatusLabel, VerificationLabel } from '../components/common/StatusText';
import { EmptyState } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';
import { formatDateTime } from '../utils/formatters';

const STATUS_TABS: Array<ResearchJobStatus | 'All'> = [
  'All',
  'Research pending',
  'Research running',
  'Research completed',
  'Research failed',
  'Manual review required',
];

export const ResearchQueue: React.FC = () => {
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { guard } = usePermissions();
  const { run } = useActionRunner();

  const [activeStatus, setActiveStatus] = useState<ResearchJobStatus | 'All'>('All');
  const [expandedJobIds, setExpandedJobIds] = useState<Record<string, boolean>>({});
  const [runningJobId, setRunningJobId] = useState<string | null>(null);

  const jobs = useMemo(() => {
    void version;
    return researchJobService.listAll();
  }, [version]);

  const pipelineCounts = useMemo(() => {
    void version;
    return researchJobService.getPipelineCounts();
  }, [version]);

  const profileMap = useMemo(() => {
    void version;
    return new Map(personProfileService.listAll().map((p) => [p.id, p]));
  }, [version]);

  const identityMap = useMemo(() => {
    void version;
    return new Map(socialIdentityService.listAll().map((i) => [i.id, i]));
  }, [version]);

  const commentMap = useMemo(() => {
    void version;
    return new Map(commentService.listAll().map((c) => [c.id, c]));
  }, [version]);

  const filteredJobs = useMemo(
    () =>
      activeStatus === 'All'
        ? jobs
        : jobs.filter((j) => j.status === activeStatus),
    [jobs, activeStatus],
  );

  const pipelineStages = [
    { label: 'Comment collection', value: pipelineCounts.collectedComments },
    { label: 'Comment classification', value: pipelineCounts.classifiedComments },
    { label: 'Unique identity detection', value: pipelineCounts.uniqueIdentities },
    { label: 'Business relevance filtering', value: pipelineCounts.relevantFiltered },
    { label: 'Profile research', value: pipelineCounts.researchActiveOrDone },
    { label: 'Evidence extraction', value: pipelineCounts.evidenceItems },
    { label: 'Verification queue', value: pipelineCounts.awaitingVerification },
  ];

  const handleRunOrRetry = async (jobId: string, isRetry: boolean) => {
    if (!guard('runResearch')) return;
    setRunningJobId(jobId);
    if (!isLive) await new Promise((resolve) => window.setTimeout(resolve, 550));
    const ok = await run(isRetry ? 'Retry failed' : 'Research job not run', () =>
      (isRetry ? actions.retryResearchJob(jobId) : actions.runDemoResearchJob(jobId)).then(() => true),
    );
    setRunningJobId(null);
    if (!ok) return;
    if (isLive) {
      notify('Research job re-queued', 'The job is pending again and will run when the research worker picks it up.', 'info');
      return;
    }
    const updated = researchJobService.listAll().find((j) => j.id === jobId);
    notify(
      isRetry ? 'Research job retried (Demo)' : 'Research job executed (Demo)',
      `Status is now "${updated?.status ?? 'updated'}". Extracted evidence requires human verification before becoming verified fact.`,
      'info',
    );
  };

  const toggleHistory = (jobId: string) => {
    setExpandedJobIds((prev) => ({ ...prev, [jobId]: !prev[jobId] }));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            AI Research Queue
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Selective profile research pipeline — only business-relevant profiles advance past filtering. General audience and spam commenters are excluded automatically.
          </p>
        </div>
        <Link
          to="/verification"
          className="h-9 px-3.5 rounded-md bg-slate-900 hover:bg-slate-800 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Open Verification Queue ({pipelineCounts.awaitingVerification})
        </Link>
      </div>

      {/* 7-Stage Pipeline Flow */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center justify-between mb-3.5">
          <h3 className="text-xs font-semibold text-slate-900">
            Selective Intelligence Workflow
          </h3>
          <span className="text-[11px] text-slate-400">
            {isLive ? 'Live research job queue' : 'Simulated Frontend Demonstration Queue'}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {pipelineStages.map((stage, idx) => (
            <div
              key={stage.label}
              className="border border-slate-200 rounded-md p-3 bg-slate-50/50 relative"
            >
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>0{idx + 1}</span>
                {idx < pipelineStages.length - 1 && (
                  <ArrowRight className="h-3 w-3 text-slate-300 hidden xl:inline" />
                )}
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {stage.value}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                {stage.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg border border-slate-200 w-fit">
        {STATUS_TABS.map((status) => {
          const count =
            status === 'All' ? jobs.length : jobs.filter((j) => j.status === status).length;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setActiveStatus(status)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                activeStatus === status
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {status}{' '}
              <span className="font-mono text-[11px] text-slate-400 ml-1 tabular-nums">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Research Jobs List */}
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200 overflow-hidden">
        {filteredJobs.length === 0 ? (
          <EmptyState
            title="No research jobs in this status"
            description="Select another status tab to inspect active, completed, failed, or manual-review jobs."
            actionLabel="View All Jobs"
            onAction={() => setActiveStatus('All')}
          />
        ) : (
          filteredJobs.map((job) => {
            const profile = profileMap.get(job.profileId);
            const identity = job.socialIdentityId ? identityMap.get(job.socialIdentityId) : undefined;
            const triggerComment = job.triggerCommentId ? commentMap.get(job.triggerCommentId) : undefined;
            const expanded = Boolean(expandedJobIds[job.id]);
            const isRunning = runningJobId === job.id;

            return (
              <div key={job.id} className="p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <Avatar
                      name={profile?.fullName ?? identity?.displayName ?? job.profileId}
                      src={profile?.avatar ?? identity?.avatar}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {profile ? (
                          <Link
                            to={`/profiles/${profile.id}`}
                            className="text-sm font-semibold text-slate-900 hover:text-blue-700"
                          >
                            {profile.fullName}
                          </Link>
                        ) : (
                          <span className="text-sm font-semibold text-slate-900">
                            {job.profileId}
                          </span>
                        )}
                        <span className="text-slate-300">·</span>
                        <ResearchStatusLabel status={job.status} />
                        {profile && (
                          <>
                            <span className="text-slate-300">·</span>
                            <VerificationLabel status={profile.verificationStatus} />
                          </>
                        )}
                      </div>

                      <div className="text-xs text-slate-600 mt-1">
                        {profile
                          ? `${profile.designation} · ${profile.companyName}`
                          : 'Unlinked profile'}{' '}
                        {identity && (
                          <span className="text-slate-400 font-mono">
                            ({identity.platform}: {identity.username})
                          </span>
                        )}
                      </div>

                      {triggerComment && (
                        <p className="text-xs text-slate-500 mt-1.5 line-clamp-2 max-w-3xl">
                          Trigger interaction: &ldquo;{triggerComment.commentText}&rdquo;
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        <span>
                          Stage: <strong className="text-slate-700">{job.currentStage}</strong>
                        </span>
                        <span className="tabular-nums">Attempts: {job.attempts}</span>
                        <span className="tabular-nums">
                          Evidence extracted: {job.evidenceExtractedCount}
                        </span>
                        <span className="tabular-nums">
                          Updated: {formatDateTime(job.updatedAt)}
                        </span>
                      </div>

                      {job.lastError && (
                        <div className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                          Last error: {job.lastError}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {/* Live jobs are run by the backend worker, never from the browser. */}
                    {!isLive && (job.status === 'Research pending' || job.status === 'Research running') && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleRunOrRetry(job.id, false)}
                        className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        Run Demo Research
                      </button>
                    )}

                    {(job.status === 'Research failed' ||
                      job.status === 'Manual review required') && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleRunOrRetry(job.id, true)}
                        className="h-8 px-3 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCw className="h-3.5 w-3.5" />
                        )}
                        Retry Research
                      </button>
                    )}

                    {profile && (
                      <Link
                        to={`/profiles/${profile.id}`}
                        className="h-8 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center whitespace-nowrap"
                      >
                        Inspect Profile
                      </Link>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleHistory(job.id)}
                      className="h-8 px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <History className="h-3.5 w-3.5" />
                      History ({job.history.length})
                      {expanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="pt-3 border-t border-slate-100">
                    <div className="text-[11px] font-semibold text-slate-500 mb-2">
                      Research Execution History
                    </div>
                    <div className="space-y-2">
                      {job.history.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded-md px-3 py-2"
                        >
                          <div>
                            <span className="font-medium text-slate-900">{entry.stage}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span className="text-slate-700">{entry.message}</span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                            {formatDateTime(entry.timestamp)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
