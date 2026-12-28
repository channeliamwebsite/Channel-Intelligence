import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpDown,
  CornerDownRight,
  Download,
  Eye,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  Comment,
  CommentCategory,
  Platform,
  ProcessingStatus,
  Sentiment,
} from '../types';
import {
  commentService,
  contentSourceService,
  personProfileService,
  socialIdentityService,
} from '../services';
import { CommentSortField } from '../services/commentService';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, isLive, useActionRunner } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import { IdentityMatchLabel, IntentLabel } from '../components/common/StatusText';
import { ScoreCell } from '../components/common/ScoreMetric';
import { EmptyState, PaginationBar, TableSkeleton } from '../components/common/TablePrimitives';
import { CommentDetailDrawer } from '../components/comments/CommentDetailDrawer';
import { useToast } from '../components/common/ToastProvider';
import { EXPORT_NOTE, exportToCsv, formatDate } from '../utils/formatters';

const COMMENT_CATEGORIES: CommentCategory[] = [
  'Business Interest',
  'Partnership Interest',
  'Sponsorship Interest',
  'Event Interest',
  'Business Advisory',
  'Editorial Interest',
  'Professional Networking',
  'Entrepreneurial Interest',
  ...(isLive ? (['Investment Interest'] as const) : []),
  'Product/Service Enquiry',
  'General Appreciation',
  'Educational Interest',
  'Irrelevant/Spam',
];

export const Comments: React.FC = () => {
  const version = useRepositoryVersion();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();
  const { run: runExport } = useActionRunner();
  const { run: runLoad, pending: loadingVideo } = useActionRunner();

  const [search, setSearch] = useState('');
  const [platform, setPlatform] = useState<Platform | 'All'>('All');
  const [contentSourceId, setContentSourceId] = useState<string>(
    searchParams.get('sourceId') || 'All',
  );
  const [category, setCategory] = useState<CommentCategory | 'All'>('All');
  const [businessRelevance, setBusinessRelevance] = useState<
    'All' | 'Relevant' | 'Not Relevant'
  >('All');
  const [sentiment, setSentiment] = useState<Sentiment | 'All'>('All');
  const [dateRange, setDateRange] = useState<'All' | '24h' | '7d' | '14d' | '30d'>('All');
  const [processingStatus, setProcessingStatus] = useState<ProcessingStatus | 'All'>('All');
  const [identityFilter, setIdentityFilter] = useState<{
    id: string;
    label: string;
  } | null>(() => {
    const paramId = searchParams.get('identityId');
    if (!paramId) return null;
    const sid = socialIdentityService.getById(paramId);
    return sid ? { id: sid.id, label: sid.displayName } : null;
  });

  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [sortField, setSortField] = useState<CommentSortField>('createdAt');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(
    searchParams.get('commentId'),
  );
  const [loading, setLoading] = useState(false);

  // Sync URL query params if navigated from Sources or Global Search
  useEffect(() => {
    const srcParam = searchParams.get('sourceId');
    if (srcParam) setContentSourceId(srcParam);
    const cmtParam = searchParams.get('commentId');
    if (cmtParam) setSelectedCommentId(cmtParam);
    const idParam = searchParams.get('identityId');
    if (idParam) {
      const sid = socialIdentityService.getById(idParam);
      if (sid) setIdentityFilter({ id: sid.id, label: sid.displayName });
    }
  }, [searchParams]);

  const sources = useMemo(() => {
    void version;
    return contentSourceService.listAll();
  }, [version]);

  const sourceMap = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  const identityMap = useMemo(() => {
    void version;
    return new Map(socialIdentityService.listAll().map((i) => [i.id, i]));
  }, [version]);

  const profileMap = useMemo(() => {
    void version;
    return new Map(personProfileService.listAll().map((p) => [p.id, p]));
  }, [version]);

  const metrics = useMemo(() => {
    void version;
    return commentService.getSummaryMetrics();
  }, [version]);

  const result = useMemo(() => {
    void version;
    return commentService.query(
      {
        search,
        platform,
        contentSourceId,
        category,
        businessRelevance,
        sentiment,
        dateRange,
        processingStatus,
        socialIdentityId: identityFilter?.id,
      },
      { page, pageSize },
      { field: sortField, direction: sortDirection },
    );
  }, [
    version,
    search,
    platform,
    contentSourceId,
    category,
    businessRelevance,
    sentiment,
    dateRange,
    processingStatus,
    identityFilter,
    page,
    sortField,
    sortDirection,
  ]);

  // Live: a video's older comments may not be among the newest ones loaded at start.
  const videoTotal = sourceMap.get(contentSourceId)?.commentsCollected ?? 0;
  const videoLoaded = useMemo(() => {
    void version;
    return isLive && contentSourceId !== 'All'
      ? commentService.listAll().filter((c) => c.contentSourceId === contentSourceId).length
      : 0;
  }, [version, contentSourceId]);
  useEffect(() => {
    if (isLive && contentSourceId !== 'All' && videoLoaded < videoTotal) {
      void runLoad('Older comments not loaded', () => actions.loadSourceComments(contentSourceId));
    }
  }, [contentSourceId, videoLoaded, videoTotal, runLoad]);

  const selectedComment: Comment | null = useMemo(() => {
    void version;
    if (!selectedCommentId) return null;
    return commentService.getById(selectedCommentId) ?? null;
  }, [selectedCommentId, version]);

  const triggerBriefTransition = () => {
    setLoading(true);
    window.setTimeout(() => setLoading(false), 120);
  };

  const resetAllFilters = () => {
    setSearch('');
    setPlatform('All');
    setContentSourceId('All');
    setCategory('All');
    setBusinessRelevance('All');
    setSentiment('All');
    setDateRange('All');
    setProcessingStatus('All');
    setIdentityFilter(null);
    setPage(1);
    setSearchParams({});
    triggerBriefTransition();
  };

  const toggleSort = (field: CommentSortField) => {
    if (sortField === field) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
    setPage(1);
  };

  const handleExportCsv = async () => {
    const allFiltered = commentService.query(
      {
        search,
        platform,
        contentSourceId,
        category,
        businessRelevance,
        sentiment,
        dateRange,
        processingStatus,
        socialIdentityId: identityFilter?.id,
      },
      { page: 1, pageSize: 500 },
      { field: sortField, direction: sortDirection },
    );

    const rows = allFiltered.items.map((c) => {
      const sid = identityMap.get(c.socialIdentityId);
      const prof = c.commenterId ? profileMap.get(c.commenterId) : undefined;
      const src = sourceMap.get(c.contentSourceId);
      return {
        id: c.id,
        type: c.interactionType,
        platform: c.platform,
        socialIdentity: sid ? `${sid.displayName} (${sid.username})` : c.socialIdentityId,
        identityMatchStatus: sid?.matchStatus ?? 'Unmatched',
        consolidatedProfile: prof?.fullName ?? 'Unlinked',
        designation: prof?.designation ?? 'Unknown',
        company: prof?.companyName ?? 'Unknown',
        sourceTitle: src?.title ?? c.contentSourceId,
        category: c.category,
        businessIntent: c.businessIntent,
        relevanceScore: c.relevanceScore,
        editorialRelevance: c.signals.editorialRelevance,
        industry: c.industryClassification,
        suggestedOpportunity: c.suggestedOpportunity,
        commentText: c.commentText,
        createdAt: c.createdAt,
      };
    });

    // Live mode: the export is recorded in the audit log before the file is produced.
    const logged = await runExport('Export not recorded', () =>
      actions.logExport('comments', rows.length).then(() => true),
    );
    if (!logged) return;
    exportToCsv(
      'channeliam-comment-intelligence.csv',
      [
        { key: 'id', label: 'Comment ID' },
        { key: 'type', label: 'Type' },
        { key: 'platform', label: 'Platform' },
        { key: 'socialIdentity', label: 'Social Identity' },
        { key: 'identityMatchStatus', label: 'Identity Match' },
        { key: 'consolidatedProfile', label: 'Consolidated Profile' },
        { key: 'designation', label: 'Designation' },
        { key: 'company', label: 'Company' },
        { key: 'sourceTitle', label: 'Content Source' },
        { key: 'category', label: 'AI Category' },
        { key: 'businessIntent', label: 'Business Intent' },
        { key: 'relevanceScore', label: 'Relevance Score' },
        { key: 'editorialRelevance', label: 'Editorial Relevance' },
        { key: 'industry', label: 'Industry' },
        { key: 'suggestedOpportunity', label: 'Suggested Opportunity' },
        { key: 'commentText', label: 'Comment Text' },
        { key: 'createdAt', label: 'Timestamp' },
      ],
      rows,
    );
    notify('CSV exported', `Downloaded ${rows.length} comments from Comment Intelligence.${EXPORT_NOTE}`, 'success');
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Comment Intelligence
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Analyze audience interactions across Channeliam content and discover business opportunities.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetAllFilters}
            className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Filters
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="h-9 px-3.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Total Comments</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.totalComments}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">{isLive ? 'Comments & replies' : 'Comments & replies (Demo seed)'}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Business Relevant</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.businessRelevant}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {Math.round((metrics.businessRelevant / Math.max(1, metrics.totalComments)) * 100)}% relevance yield
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">High Intent</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {metrics.highIntent}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Sponsorship, partnership &amp; event signals</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Potential Leads</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.potentialLeads}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Linked unique business profiles</div>
        </div>
      </div>

      {/* Search & 7 Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search comment text, commenter name, handle, or video title..."
              className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-500"
            />
          </div>
          {identityFilter && (
            <div className="inline-flex items-center gap-2 px-3 h-9 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-800">
              <span>Commenter: {identityFilter.label}</span>
              <button
                type="button"
                onClick={() => {
                  setIdentityFilter(null);
                  setPage(1);
                }}
                aria-label="Clear commenter filter"
                className="text-blue-600 hover:text-blue-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          <select
            aria-label="Filter by platform"
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value as Platform | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Platform: All</option>
            <option value="YouTube">YouTube</option>
            <option value="Instagram">Instagram</option>
            <option value="Facebook">Facebook</option>
            <option value="Meta Ads">Meta Ads</option>
          </select>

          <select
            aria-label="Filter by content source"
            value={contentSourceId}
            onChange={(e) => {
              setContentSourceId(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Source: All</option>
            {sources.map((src) => (
              <option key={src.id} value={src.id}>
                {src.sourceType} · {src.title.slice(0, 32)}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as CommentCategory | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Category: All</option>
            {COMMENT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by business relevance"
            value={businessRelevance}
            onChange={(e) => {
              setBusinessRelevance(e.target.value as 'All' | 'Relevant' | 'Not Relevant');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Relevance: All</option>
            <option value="Relevant">Business Relevant</option>
            <option value="Not Relevant">Not Relevant</option>
          </select>

          <select
            aria-label="Filter by sentiment"
            value={sentiment}
            onChange={(e) => {
              setSentiment(e.target.value as Sentiment | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Sentiment: All</option>
            <option value="Positive">Positive</option>
            <option value="Inquisitive">Inquisitive</option>
            <option value="Neutral">Neutral</option>
            <option value="Critical">Critical</option>
          </select>

          <select
            aria-label="Filter by date range"
            value={dateRange}
            onChange={(e) => {
              setDateRange(e.target.value as 'All' | '24h' | '7d' | '14d' | '30d');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Date: All</option>
            <option value="24h">Last 48h</option>
            <option value="7d">Last 7 days</option>
            <option value="14d">Last 14 days</option>
            <option value="30d">Last 30 days</option>
          </select>

          <select
            aria-label="Filter by processing status"
            value={processingStatus}
            onChange={(e) => {
              setProcessingStatus(e.target.value as ProcessingStatus | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Status: All</option>
            {isLive && <option value="Pending Classification">Pending AI</option>}
            <option value="Reviewed">Reviewed</option>
            <option value="Queued for Research">Queued for Research</option>
            <option value="Classified">Classified</option>
            <option value="Filtered Out">Filtered Out</option>
          </select>
        </div>
      </div>

      {/* Comments Data Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading || (loadingVideo && result.items.length === 0) ? (
          <TableSkeleton rows={8} />
        ) : result.items.length === 0 ? (
          <EmptyState
            title="No comments match these filters"
            description="Adjust your search query or clear one of the active platform, category, or relevance filters."
            actionLabel="Clear All Filters"
            onAction={resetAllFilters}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Commenter</th>
                    <th className="py-2.5 px-3 min-w-[260px]">Comment</th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('platform')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Platform
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">Content Source</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Business Intent</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('relevanceScore')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                      >
                        Relevance
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('createdAt')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Date
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {result.items.map((comment) => {
                    const sid = identityMap.get(comment.socialIdentityId);
                    const profile = comment.commenterId
                      ? profileMap.get(comment.commenterId)
                      : undefined;
                    const src = sourceMap.get(comment.contentSourceId);

                    return (
                      <tr
                        key={comment.id}
                        onClick={() => setSelectedCommentId(comment.id)}
                        className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4 align-top">
                          <div className="flex items-start gap-2.5 min-w-[170px]">
                            <Avatar
                              name={profile?.fullName ?? sid?.displayName ?? 'Unknown'}
                              src={profile?.avatar ?? sid?.avatar}
                              size="sm"
                            />
                            <div className="min-w-0">
                              {profile ? (
                                <Link
                                  to={`/profiles/${profile.id}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="font-medium text-slate-900 hover:text-blue-700 hover:underline block truncate"
                                >
                                  {profile.fullName}
                                </Link>
                              ) : (
                                <span className="font-medium text-slate-900 block truncate">
                                  {sid?.displayName ?? 'Unmatched User'}
                                </span>
                              )}
                              <div className="text-[11px] text-slate-500 truncate">
                                {profile
                                  ? `${profile.designation} · ${profile.companyName}`
                                  : sid?.username}
                              </div>
                              {!profile && sid && (
                                <div className="mt-0.5">
                                  <IdentityMatchLabel status={sid.matchStatus} />
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top max-w-md">
                          <div className="flex items-start gap-1.5">
                            {comment.interactionType === 'reply' && (
                              <CornerDownRight className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                            )}
                            <p className="text-slate-700 line-clamp-2 leading-relaxed">
                              {comment.commentText}
                            </p>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-400">
                            {comment.processingStatus === 'Pending Classification'
                              ? (comment.platform === 'YouTube' || !isLive ? 'Awaiting AI classification' : 'Not classified')
                              : `${comment.industryClassification} · Editorial ${comment.signals.editorialRelevance ?? 0}%`}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top text-slate-700 whitespace-nowrap">
                          {comment.platform}
                        </td>
                        <td className="py-3 px-3 align-top max-w-[190px]">
                          <div className="text-slate-800 truncate" title={src?.title}>
                            {src?.title ?? comment.contentSourceId}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {src?.sourceType}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top text-slate-700 whitespace-nowrap">
                          {comment.category ?? <span className="text-slate-400">Pending</span>}
                        </td>
                        <td className="py-3 px-3 align-top">
                          <IntentLabel intent={comment.businessIntent} />
                        </td>
                        <td className="py-3 px-3 align-top text-right">
                          <ScoreCell value={comment.relevanceScore} tone="opportunity" />
                        </td>
                        <td className="py-3 px-3 align-top text-slate-500 whitespace-nowrap tabular-nums">
                          {formatDate(comment.createdAt)}
                        </td>
                        <td
                          className="py-3 px-4 align-top text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedCommentId(comment.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Inspect
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={result.page}
              totalPages={result.totalPages}
              totalItems={result.total}
              pageSize={result.pageSize}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      {/* Slide-Over Detail Drawer */}
      <CommentDetailDrawer
        comment={selectedComment}
        onClose={() => {
          setSelectedCommentId(null);
          if (searchParams.get('commentId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('commentId');
            setSearchParams(next);
          }
        }}
        onSelectComment={(c) => setSelectedCommentId(c.id)}
        onFilterRelated={(sidId, label) => {
          setIdentityFilter({ id: sidId, label });
          setPage(1);
        }}
      />
    </div>
  );
};
