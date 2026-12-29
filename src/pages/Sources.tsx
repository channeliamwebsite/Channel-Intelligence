import React, { Suspense, lazy, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ExternalLink,
  Info,
  MessageSquareText,
  PauseCircle,
  Pencil,
  Plus,
  Power,
  Search,
  X,
} from 'lucide-react';
import { contentSourceService } from '../services';
import { actions, isLive, useActionRunner } from '../services/actions';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { ContentSource, ContentSourceType, Platform } from '../types';
import { formatDateTime } from '../utils/formatters';
import { toSafeExternalUrl, UNSAFE_URL_MESSAGE } from '../utils/url';
import { EmptyState, PaginationBar } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';

// Loaded only in live mode, so demo builds never fetch it.
const SyncPanel = lazy(() => import('../components/youtube/SyncPanel'));
const MetaImportPanels = lazy(() => import('../components/meta/MetaImportPanels'));

const PAGE_SIZE = 25;

const INGESTION_LABEL: Record<NonNullable<ContentSource['imported']>['ingestionStatus'], { text: string; tone: string }> = {
  not_synced: { text: 'Comments not read yet', tone: 'text-slate-500' },
  in_progress: { text: 'Reading comments', tone: 'text-blue-700' },
  complete: { text: 'Comments up to date', tone: 'text-slate-500' },
  limited: { text: 'Stopped at the comment limit', tone: 'text-slate-500' },
  comments_disabled: { text: 'Comments are off', tone: 'text-slate-500' },
  unavailable: { text: 'No longer available', tone: 'text-amber-700' },
  failed: { text: 'Import failed', tone: 'text-red-700' },
};

const PLATFORMS: Platform[] = ['YouTube', 'Instagram', 'Facebook', 'Meta Ads'];

const SOURCE_TYPES_BY_PLATFORM: Record<Platform, ContentSourceType[]> = {
  YouTube: ['YouTube Editorial', 'YouTube Interview', 'YouTube Business Story', ...(isLive ? (['YouTube Video'] as const) : [])],
  Instagram: ['Instagram Reel', ...(isLive ? (['Instagram Post'] as const) : [])],
  Facebook: ['Facebook Post'],
  'Meta Ads': ['Meta Campaign'],
};

const ALL_SOURCE_TYPES: ContentSourceType[] = [
  'YouTube Editorial',
  'YouTube Interview',
  'YouTube Business Story',
  ...(isLive ? (['YouTube Video'] as const) : []),
  'Instagram Reel',
  ...(isLive ? (['Instagram Post'] as const) : []),
  'Facebook Post',
  'Meta Campaign',
];

interface SourceFormState {
  platform: Platform;
  title: string;
  url: string;
  sourceType: ContentSourceType;
  externalContentId: string;
  accountName: string;
}

const INITIAL_FORM: SourceFormState = {
  platform: 'YouTube',
  title: '',
  url: '',
  sourceType: 'YouTube Editorial',
  externalContentId: '',
  accountName: 'Channeliam Official',
};

export const Sources: React.FC = () => {
  const version = useRepositoryVersion();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { guard } = usePermissions();
  const { run, pending } = useActionRunner();

  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState<Platform | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<
    'All' | 'Active' | 'Paused' | 'Disabled' | 'Demo Seed' | 'Import failed'
  >('All');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SourceFormState>(INITIAL_FORM);

  const allSources = useMemo(() => {
    void version;
    return contentSourceService.listAll();
  }, [version]);

  const filteredSources = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSources.filter((src) => {
      if (platformFilter !== 'All' && src.platform !== platformFilter) return false;
      if (statusFilter === 'Import failed') {
        if (src.imported?.ingestionStatus !== 'failed') return false;
      } else if (statusFilter !== 'All' && src.collectionStatus !== statusFilter) return false;
      if (q) {
        const hay =
          `${src.title} ${src.sourceType} ${src.externalContentId} ${src.accountName} ${src.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allSources, search, platformFilter, statusFilter]);

  // Live channels can have hundreds of videos; the demo list always fits one page.
  const totalPages = isLive ? Math.max(1, Math.ceil(filteredSources.length / PAGE_SIZE)) : 1;
  const safePage = Math.min(page, totalPages);
  const visibleSources = isLive ? filteredSources.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE) : filteredSources;
  const editingImported = Boolean(editingId && allSources.find((s) => s.id === editingId)?.imported);

  const summary = useMemo(() => {
    const active = allSources.filter((s) => s.collectionStatus === 'Active').length;
    const pausedOrDisabled = allSources.filter(
      (s) => s.collectionStatus === 'Paused' || s.collectionStatus === 'Disabled',
    ).length;
    const demoSeeds = allSources.filter((s) => s.collectionStatus === 'Demo Seed').length;
    const totalComments = allSources.reduce((acc, s) => acc + s.commentsCollected, 0);
    const latestTimestamp = allSources.reduce<string | null>((latest, s) => {
      if (!latest) return s.lastCollectedAt;
      return new Date(s.lastCollectedAt).getTime() > new Date(latest).getTime()
        ? s.lastCollectedAt
        : latest;
    }, null);

    return {
      total: allSources.length,
      active,
      pausedOrDisabled,
      demoSeeds,
      totalComments,
      latestTimestamp,
    };
  }, [allSources]);

  const openAddModal = () => {
    setEditingId(null);
    setForm(INITIAL_FORM);
    setModalOpen(true);
  };

  const openEditModal = (src: ContentSource) => {
    setEditingId(src.id);
    setForm({
      platform: src.platform,
      title: src.title,
      url: src.url,
      sourceType: src.sourceType,
      externalContentId: src.externalContentId,
      accountName: src.accountName,
    });
    setModalOpen(true);
  };

  const handlePlatformChange = (platform: Platform) => {
    const validTypes = SOURCE_TYPES_BY_PLATFORM[platform];
    const defaultAccount =
      platform === 'YouTube'
        ? 'Channeliam Official'
        : platform === 'Instagram'
          ? '@channeliam.official'
          : platform === 'Facebook'
            ? 'Channeliam Business Network'
            : 'Channeliam Events & Partnerships';
    setForm((prev) => ({
      ...prev,
      platform,
      sourceType: validTypes.includes(prev.sourceType) ? prev.sourceType : validTypes[0],
      accountName: prev.accountName || defaultAccount,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (!guard('manageSources')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    if (!form.title.trim() || !form.url.trim() || !form.externalContentId.trim()) {
      notify('Missing details', 'Please complete content title, URL, and external content ID.', 'warning');
      return;
    }
    const safeUrl = toSafeExternalUrl(form.url);
    if (!safeUrl) {
      notify('Invalid content URL', UNSAFE_URL_MESSAGE, 'warning');
      return;
    }

    if (editingId) {
      const ok = await run('Source not updated', () =>
        actions
          .updateContentSource(editingId, {
            title: form.title.trim(),
            url: safeUrl,
            sourceType: form.sourceType,
            externalContentId: form.externalContentId.trim(),
            accountName: form.accountName.trim(),
          })
          .then(() => true),
      );
      if (!ok) return;
      notify('Source updated', `Updated content source "${form.title.trim()}".`, 'success');
    } else {
      const ok = await run('Source not registered', () =>
        actions
          .addContentSource({
            platform: form.platform,
            title: form.title.trim(),
            url: safeUrl,
            sourceType: form.sourceType,
            externalContentId: form.externalContentId.trim(),
            accountName: form.accountName.trim() || 'Channeliam Official',
          })
          .then(() => true),
      );
      if (!ok) return;
      notify(
        'Source registered',
        isLive
          ? `Registered "${form.title.trim()}". Comments are collected once the platform integration is connected.`
          : `Registered "${form.title.trim()}" as a Demo Seed source.`,
        'success',
      );
    }
    setModalOpen(false);
  };

  const handleToggleStatus = async (src: ContentSource) => {
    if (!guard('manageSources')) return;
    const nextStatus = await run('Source status not changed', () => actions.toggleSourceStatus(src));
    if (!nextStatus) return;
    notify(
      nextStatus === 'Disabled' ? 'Source disabled' : 'Source enabled',
      nextStatus === 'Disabled'
        ? `Disabled source "${src.title}".`
        : `Enabled source "${src.title}".`,
      'info',
    );
  };

  const renderStatusText = (status: ContentSource['collectionStatus']) => {
    switch (status) {
      case 'Active':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            {isLive ? 'Active' : 'Active (Demo)'}
          </span>
        );
      case 'Paused':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
            <PauseCircle className="h-3.5 w-3.5 shrink-0" />
            Paused
          </span>
        );
      case 'Disabled':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
            <Power className="h-3.5 w-3.5 shrink-0" />
            Disabled
          </span>
        );
      case 'Demo Seed':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 whitespace-nowrap">
            <Info className="h-3.5 w-3.5 shrink-0" />
            Demo Seed
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Content Sources</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track YouTube editorial videos, interviews, business stories, Instagram Reels, Facebook
            posts, and Meta ad campaigns monitored for audience intelligence.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Source
        </button>
      </div>

      {/* Transparent Demo Mode Notice */}
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600">
        <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          {isLive ? (
            <>
              <strong className="font-semibold text-slate-900">Live workspace:</strong> Sources are
              saved to the workspace database. Posts, videos and comments are imported only when
              someone starts an import. Meta Ads is not available.
            </>
          ) : (
            <>
              <strong className="font-semibold text-slate-900">Demonstration Dataset:</strong> Live
              comment ingestion via YouTube Data API and Meta Graph API is scheduled for Phase 2 backend
              integration. Sources added here are saved locally as Demo Seed records ready for backend
              cutover.
            </>
          )}
        </p>
      </div>

      {isLive && (
        <Suspense fallback={null}>
          <SyncPanel />
          <MetaImportPanels />
        </Suspense>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Total Monitored Sources</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {summary.total}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {summary.active} Active · {summary.pausedOrDisabled} Paused/Disabled
            {summary.demoSeeds > 0 ? ` · ${summary.demoSeeds} Added` : ''}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Active Sources</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {summary.active}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            YouTube, Instagram, Facebook &amp; Meta Ads
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Total Comments Collected</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {summary.totalComments}
          </div>
          <div className="text-xs text-slate-500 mt-1">{isLive ? 'Interactions mapped to sources' : 'Demo interactions mapped to sources'}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">{isLive ? 'Latest Interaction' : 'Last Demo Snapshot'}</div>
          <div className="text-sm font-semibold text-slate-900 tabular-nums mt-2">
            {summary.latestTimestamp ? formatDateTime(summary.latestTimestamp) : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">{isLive ? 'Updated by manual sync' : 'Live polling pending Phase 2'}</div>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search title, content ID, account..."
              className="w-full pl-8 pr-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={platformFilter}
              onChange={(e) => {
                setPlatformFilter(e.target.value as Platform | 'All');
                setPage(1);
              }}
              aria-label="Filter by platform"
              className="px-2.5 py-1.5 text-xs text-slate-700 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-500"
            >
              <option value="All">All Platforms</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              aria-label="Filter by status"
              className="px-2.5 py-1.5 text-xs text-slate-700 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-500"
            >
              <option value="All">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Paused">Paused</option>
              <option value="Disabled">Disabled</option>
              {isLive ? <option value="Import failed">Import failed</option> : <option value="Demo Seed">Demo Seed</option>}
            </select>
          </div>
        </div>

        {filteredSources.length === 0 ? (
          <EmptyState
            title="No content sources match your filters"
            description="Adjust the platform or status filter, or register a new Channeliam content source."
            actionLabel="Reset Filters"
            onAction={() => {
              setSearch('');
              setPlatformFilter('All');
              setStatusFilter('All');
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">Content Source</th>
                  <th className="py-2.5 px-4">Platform &amp; Type</th>
                  <th className="py-2.5 px-4">Content ID</th>
                  <th className="py-2.5 px-4 text-right">Comments</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Last Snapshot</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleSources.map((src) => (
                  <tr key={src.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className={`py-3 px-4 max-w-md ${src.imported ? 'min-w-[280px]' : ''}`}>
                      {src.imported?.thumbnailUrl && (
                        <img
                          src={src.imported.thumbnailUrl}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="float-left mr-3 h-10 w-[71px] rounded object-cover bg-slate-100"
                        />
                      )}
                      <div className="font-medium text-slate-900 leading-snug">{src.title}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                        <span>{src.accountName}</span>
                        <span>·</span>
                        <a
                          href={toSafeExternalUrl(src.url)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700"
                        >
                          Source URL
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{src.platform}</div>
                      <div className="text-[11px] text-slate-500">{src.sourceType}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {src.externalContentId}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {src.commentsCollected}
                      {src.imported && (
                        <div className="text-[11px] font-normal text-slate-500">
                          {[
                            src.imported.commentCount !== null && `${src.imported.commentCount.toLocaleString()} on ${src.platform}`,
                            src.imported.viewCount !== null && `${src.imported.viewCount.toLocaleString()} views`,
                            src.imported.likeCount !== null && `${src.imported.likeCount.toLocaleString()} likes`,
                          ].filter(Boolean).map((t) => <div key={String(t)}>{t}</div>)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {renderStatusText(src.collectionStatus)}
                      {src.imported && (
                        <div
                          className={`text-[11px] mt-0.5 ${INGESTION_LABEL[src.imported.ingestionStatus].tone}`}
                          title={src.imported.ingestionError ?? undefined}
                        >
                          {INGESTION_LABEL[src.imported.ingestionStatus].text}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(src.lastCollectedAt)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/comments?sourceId=${src.id}`)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                        >
                          <MessageSquareText className="h-3 w-3" />
                          Comments
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(src)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                          title="Edit Source"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(src)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                            src.collectionStatus === 'Disabled'
                              ? 'border-emerald-200 text-emerald-700 bg-white hover:bg-emerald-50'
                              : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <Power className="h-3 w-3" />
                          {src.collectionStatus === 'Disabled' ? 'Enable' : 'Disable'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {totalPages > 1 && (
              <PaginationBar
                page={safePage}
                totalPages={totalPages}
                totalItems={filteredSources.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
              />
            )}
          </div>
        )}
      </div>

      {/* Add / Edit Source Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Edit Content Source' : 'Add Content Source'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Platform</label>
                  <select
                    value={form.platform}
                    disabled={Boolean(editingId)}
                    onChange={(e) => handlePlatformChange(e.target.value as Platform)}
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-500"
                  >
                    {PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Source Type</label>
                  <select
                    value={form.sourceType}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        sourceType: e.target.value as ContentSourceType,
                      }))
                    }
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:border-blue-500"
                  >
                    {(editingId
                      ? ALL_SOURCE_TYPES
                      : SOURCE_TYPES_BY_PLATFORM[form.platform]
                    ).map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Content Title</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g., Kerala Manufacturing Founders Roundtable 2027"
                  className="w-full px-3 py-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Content URL</label>
                <input
                  type="url"
                  required
                  readOnly={editingImported}
                  value={form.url}
                  onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
                  placeholder="https://youtube.com/watch?v=..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    External Content ID
                  </label>
                  <input
                    type="text"
                    required
                    readOnly={editingImported}
                    value={form.externalContentId}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, externalContentId: e.target.value }))
                    }
                    placeholder="YT-ED-9102"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Publishing Account / Page
                  </label>
                  <input
                    type="text"
                    required
                    value={form.accountName}
                    onChange={(e) => setForm((prev) => ({ ...prev, accountName: e.target.value }))}
                    placeholder="Channeliam Official"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-md border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors"
                >
                  {editingId ? 'Save Changes' : 'Register Source'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
