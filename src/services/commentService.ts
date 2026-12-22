import {
  AIAnalysisRecord,
  Comment,
  CommentCategory,
  ContentSource,
  ContentSourceType,
  PaginatedResult,
  PaginationParams,
  Platform,
  ProcessingStatus,
  Sentiment,
  SortParams,
} from '../types';
import { dataSource } from '../lib/runtimeConfig';
import { demoRepository } from './demoRepository';
import { createId } from '../utils/ids';
import { requireSafeExternalUrl } from '../utils/url';

export interface CommentFilterParams {
  search?: string;
  platform?: Platform | 'All';
  contentSourceId?: string | 'All';
  category?: CommentCategory | 'All';
  businessRelevance?: 'All' | 'Relevant' | 'Not Relevant';
  sentiment?: Sentiment | 'All';
  processingStatus?: ProcessingStatus | 'All';
  dateRange?: 'All' | '24h' | '7d' | '14d' | '30d';
  socialIdentityId?: string;
  commenterId?: string;
}

export type CommentSortField = 'createdAt' | 'relevanceScore' | 'likes' | 'platform';

export interface ICommentService {
  query(
    filters: CommentFilterParams,
    pagination: PaginationParams,
    sort: SortParams<CommentSortField>,
  ): PaginatedResult<Comment>;
  listAll(): Comment[];
  getById(id: string): Comment | undefined;
  getByProfileId(profileId: string): Comment[];
  getBySocialIdentityId(socialIdentityId: string): Comment[];
  getRelatedComments(commentId: string): Comment[];
  getSummaryMetrics(): {
    totalComments: number;
    businessRelevant: number;
    highIntent: number;
    potentialLeads: number;
  };
  setRelevance(commentId: string, isBusinessRelevant: boolean): Comment | undefined;
}

export interface IAIAnalysisService {
  listAll(): AIAnalysisRecord[];
  getForTarget(targetType: 'comment' | 'profile', targetId: string): AIAnalysisRecord[];
}

export interface IContentSourceService {
  listAll(): ContentSource[];
  getById(id: string): ContentSource | undefined;
  addSource(payload: {
    platform: Platform;
    title: string;
    url: string;
    sourceType: ContentSourceType;
    externalContentId: string;
    accountName: string;
  }): ContentSource;
  updateSource(
    id: string,
    updates: Partial<
      Pick<
        ContentSource,
        'title' | 'url' | 'sourceType' | 'externalContentId' | 'accountName' | 'collectionStatus'
      >
    >,
  ): ContentSource | undefined;
  toggleSourceStatus(id: string): ContentSource | undefined;
}

export const commentService: ICommentService = {
  listAll() {
    return demoRepository.getState().comments;
  },

  getById(id) {
    return demoRepository.getState().comments.find((c) => c.id === id);
  },

  getByProfileId(profileId) {
    return demoRepository
      .getState()
      .comments.filter((c) => c.commenterId === profileId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  getBySocialIdentityId(socialIdentityId) {
    return demoRepository
      .getState()
      .comments.filter((c) => c.socialIdentityId === socialIdentityId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  getRelatedComments(commentId) {
    const state = demoRepository.getState();
    const target = state.comments.find((c) => c.id === commentId);
    if (!target) return [];
    return state.comments.filter(
      (c) =>
        c.id !== target.id &&
        (target.relatedCommentIds.includes(c.id) ||
          c.socialIdentityId === target.socialIdentityId ||
          (target.commenterId && c.commenterId === target.commenterId)),
    );
  },

  getSummaryMetrics() {
    const state = demoRepository.getState();
    const relevant = state.comments.filter((c) => c.isBusinessRelevant);
    const highIntent = state.comments.filter((c) => c.businessIntent === 'High');
    const uniqueLeadProfiles = new Set(
      relevant.filter((c) => c.commenterId).map((c) => c.commenterId),
    );
    return {
      totalComments: state.comments.length,
      businessRelevant: relevant.length,
      highIntent: highIntent.length,
      potentialLeads: uniqueLeadProfiles.size,
    };
  },

  query(filters, pagination, sort) {
    const state = demoRepository.getState();
    const q = (filters.search ?? '').trim().toLowerCase();
    const now = Date.now();

    // Looked up once per comment while searching, so index them first.
    const identities = new Map(q ? state.socialIdentities.map((i) => [i.id, i]) : []);
    const profiles = new Map(q ? state.profiles.map((p) => [p.id, p]) : []);
    const sources = new Map(q ? state.contentSources.map((s) => [s.id, s]) : []);

    const filtered = state.comments.filter((c) => {
      if (filters.socialIdentityId && c.socialIdentityId !== filters.socialIdentityId) {
        return false;
      }
      if (filters.commenterId && c.commenterId !== filters.commenterId) {
        return false;
      }
      if (filters.platform && filters.platform !== 'All' && c.platform !== filters.platform) {
        return false;
      }
      if (
        filters.contentSourceId &&
        filters.contentSourceId !== 'All' &&
        c.contentSourceId !== filters.contentSourceId
      ) {
        return false;
      }
      if (filters.category && filters.category !== 'All' && c.category !== filters.category) {
        return false;
      }
      if (filters.businessRelevance === 'Relevant' && !c.isBusinessRelevant) {
        return false;
      }
      if (filters.businessRelevance === 'Not Relevant' && c.isBusinessRelevant) {
        return false;
      }
      if (filters.sentiment && filters.sentiment !== 'All' && c.sentiment !== filters.sentiment) {
        return false;
      }
      if (
        filters.processingStatus &&
        filters.processingStatus !== 'All' &&
        c.processingStatus !== filters.processingStatus
      ) {
        return false;
      }
      if (filters.dateRange && filters.dateRange !== 'All') {
        const diffDays = (now - new Date(c.createdAt).getTime()) / 86400000;
        if (filters.dateRange === '24h' && diffDays > 2) return false;
        if (filters.dateRange === '7d' && diffDays > 7) return false;
        if (filters.dateRange === '14d' && diffDays > 14) return false;
        if (filters.dateRange === '30d' && diffDays > 30) return false;
      }
      if (q) {
        const identity = identities.get(c.socialIdentityId);
        const profile = c.commenterId ? profiles.get(c.commenterId) : undefined;
        const source = sources.get(c.contentSourceId);
        const hay = `${c.commentText} ${identity?.displayName ?? ''} ${identity?.username ?? ''} ${profile?.fullName ?? ''} ${profile?.companyName ?? ''} ${source?.title ?? ''} ${c.industryKeywords.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sort.field) {
        case 'createdAt':
          cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        case 'relevanceScore':
          cmp = (a.relevanceScore ?? -1) - (b.relevanceScore ?? -1);
          break;
        case 'likes':
          cmp = a.likes - b.likes;
          break;
        case 'platform':
          cmp = a.platform.localeCompare(b.platform);
          break;
      }
      return sort.direction === 'asc' ? cmp : -cmp;
    });

    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / pagination.pageSize));
    const safePage = Math.min(Math.max(1, pagination.page), totalPages);
    const start = (safePage - 1) * pagination.pageSize;

    return {
      items: sorted.slice(start, start + pagination.pageSize),
      total,
      page: safePage,
      pageSize: pagination.pageSize,
      totalPages,
    };
  },

  setRelevance(commentId, isBusinessRelevant) {
    let updated: Comment | undefined;
    demoRepository.update((draft) => {
      const target = draft.comments.find((c) => c.id === commentId);
      if (!target) return;
      target.isBusinessRelevant = isBusinessRelevant;
      target.processingStatus = isBusinessRelevant ? 'Reviewed' : 'Filtered Out';
      if (!isBusinessRelevant) {
        target.businessIntent = 'None';
        target.signals.businessIntent = 'None';
      } else if (target.businessIntent === 'None') {
        target.businessIntent = 'Medium';
        target.signals.businessIntent = 'Medium';
      }
      updated = { ...target };
    });
    return updated;
  },
};

export const aiAnalysisService: IAIAnalysisService = {
  listAll() {
    return demoRepository.getState().aiAnalyses;
  },

  getForTarget(targetType, targetId) {
    return demoRepository
      .getState()
      .aiAnalyses.filter((a) => a.targetType === targetType && a.targetId === targetId);
  },
};

export const contentSourceService: IContentSourceService = {
  listAll() {
    const state = demoRepository.getState();
    // Live: the database counts every comment, also those not loaded in the browser.
    if (dataSource === 'supabase') return state.contentSources;
    return state.contentSources.map((src) => ({
      ...src,
      commentsCollected: state.comments.filter((c) => c.contentSourceId === src.id).length,
    }));
  },

  getById(id) {
    return this.listAll().find((s) => s.id === id);
  },

  addSource(payload) {
    const safeUrl = requireSafeExternalUrl(payload.url);
    const now = new Date().toISOString();
    const created: ContentSource = {
      id: createId('src'),
      platform: payload.platform,
      title: payload.title.trim(),
      url: safeUrl,
      sourceType: payload.sourceType,
      externalContentId: payload.externalContentId.trim(),
      accountName: payload.accountName.trim(),
      collectionStatus: 'Demo Seed',
      commentsCollected: 0,
      lastCollectedAt: now,
      publishedAt: now,
    };
    demoRepository.update((draft) => {
      draft.contentSources.unshift(created);
    });
    return created;
  },

  updateSource(id, updates) {
    const safeUpdates =
      updates.url !== undefined ? { ...updates, url: requireSafeExternalUrl(updates.url) } : updates;
    let result: ContentSource | undefined;
    demoRepository.update((draft) => {
      const target = draft.contentSources.find((s) => s.id === id);
      if (!target) return;
      Object.assign(target, safeUpdates);
      result = { ...target };
    });
    return result;
  },

  toggleSourceStatus(id) {
    let result: ContentSource | undefined;
    demoRepository.update((draft) => {
      const target = draft.contentSources.find((s) => s.id === id);
      if (!target) return;
      target.collectionStatus =
        target.collectionStatus === 'Disabled' ? 'Active' : 'Disabled';
      result = { ...target };
    });
    return result;
  },
};
