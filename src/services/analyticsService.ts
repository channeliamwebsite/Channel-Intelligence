import {
  IntegrationItem,
  NotificationItem,
  Platform,
} from '../types';
import { demoRepository, WorkspaceSettings } from './demoRepository';

export interface DashboardAnalytics {
  kpis: {
    totalComments: number;
    uniqueProfiles: number;
    potentialBusinessLeads: number;
    verifiedProfessionals: number;
    highPriorityLeads: number;
  };
  commentTrend: { date: string; comments: number; businessRelevant: number }[];
  professionalDistribution: { name: string; value: number }[];
  leadSources: { source: string; leads: number; comments: number }[];
  industryDistribution: { industry: string; count: number }[];
  topContent: {
    id: string;
    title: string;
    platform: Platform;
    sourceType: string;
    comments: number;
    relevantComments: number;
    highIntent: number;
  }[];
  leadFunnel: { stage: string; count: number }[];
  verificationPerformance: { status: string; count: number }[];
  platformLeads: { platform: string; totalComments: number; qualifiedLeads: number }[];
}

export interface GlobalSearchResults {
  profiles: { id: string; title: string; subtitle: string; route: string }[];
  identities: { id: string; title: string; subtitle: string; route: string }[];
  companies: { id: string; title: string; subtitle: string; route: string }[];
  comments: { id: string; title: string; subtitle: string; route: string }[];
  leads: { id: string; title: string; subtitle: string; route: string }[];
}

export const analyticsService = {
  getAnalytics(filters?: {
    platform?: Platform | 'All';
    dateRange?: 'All' | '7d' | '14d' | '30d';
  }): DashboardAnalytics {
    const state = demoRepository.getState();
    const platform = filters?.platform ?? 'All';
    const dateRange = filters?.dateRange ?? 'All';
    const now = Date.now();

    const filteredComments = state.comments.filter((c) => {
      if (platform !== 'All' && c.platform !== platform) return false;
      if (dateRange !== 'All') {
        const days = (now - new Date(c.createdAt).getTime()) / 86400000;
        if (dateRange === '7d' && days > 7) return false;
        if (dateRange === '14d' && days > 14) return false;
        if (dateRange === '30d' && days > 30) return false;
      }
      return true;
    });

    const filteredProfiles =
      platform === 'All'
        ? state.profiles
        : state.profiles.filter((p) => p.platforms.includes(platform));

    const filteredProfileIds = new Set(filteredProfiles.map((p) => p.id));
    const filteredLeads = state.leads.filter((l) => filteredProfileIds.has(l.profileId));

    // A. Comment Collection Trend (12-day chronological series)
    const dayBuckets = new Map<string, { comments: number; businessRelevant: number }>();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now - i * 86400000);
      const label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      dayBuckets.set(label, { comments: 0, businessRelevant: 0 });
    }
    filteredComments.forEach((c) => {
      const label = new Date(c.createdAt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
      });
      const bucket = dayBuckets.get(label);
      if (bucket) {
        bucket.comments += 1;
        if (c.isBusinessRelevant) bucket.businessRelevant += 1;
      }
    });
    const commentTrend = Array.from(dayBuckets.entries()).map(([date, vals]) => ({
      date,
      ...vals,
    }));

    // B. Professional Distribution (Donut)
    const profGroups: Record<string, number> = {
      'CEOs & MDs': 0,
      Founders: 0,
      Entrepreneurs: 0,
      Investors: 0,
      Directors: 0,
      'Senior Professionals': 0,
      Others: 0,
    };
    filteredProfiles.forEach((p) => {
      if (['CEO', 'Managing Director', 'Chairman'].includes(p.professionalCategory)) {
        profGroups['CEOs & MDs'] += 1;
      } else if (['Founder', 'Co-founder'].includes(p.professionalCategory)) {
        profGroups['Founders'] += 1;
      } else if (['Entrepreneur', 'Business Owner'].includes(p.professionalCategory)) {
        profGroups['Entrepreneurs'] += 1;
      } else if (p.professionalCategory === 'Investor') {
        profGroups['Investors'] += 1;
      } else if (p.professionalCategory === 'Director') {
        profGroups['Directors'] += 1;
      } else if (
        ['CTO', 'CFO', 'COO', 'CXO', 'Vice President', 'General Manager', 'Senior Executive', 'Consultant', 'Industry Expert'].includes(
          p.professionalCategory,
        )
      ) {
        profGroups['Senior Professionals'] += 1;
      } else {
        profGroups['Others'] += 1;
      }
    });
    const professionalDistribution = Object.entries(profGroups).map(([name, value]) => ({
      name,
      value,
    }));

    // C. Lead Sources (Bar chart)
    const sourceBuckets: Record<string, { leads: Set<string>; comments: number }> = {
      'YouTube Editorial': { leads: new Set(), comments: 0 },
      'YouTube Interviews': { leads: new Set(), comments: 0 },
      'Instagram Reels': { leads: new Set(), comments: 0 },
      'Facebook Posts': { leads: new Set(), comments: 0 },
      'Meta Campaigns': { leads: new Set(), comments: 0 },
    };
    if (state.contentSources.some((s) => s.sourceType === 'YouTube Video')) {
      sourceBuckets['YouTube Videos'] = { leads: new Set(), comments: 0 };
    }
    if (state.contentSources.some((s) => s.sourceType === 'Instagram Post')) {
      sourceBuckets['Instagram Posts'] = { leads: new Set(), comments: 0 };
    }
    const sourceById = new Map(state.contentSources.map((s) => [s.id, s]));
    filteredComments.forEach((c) => {
      const src = sourceById.get(c.contentSourceId);
      if (!src) return;
      let key = 'YouTube Editorial';
      if (src.sourceType === 'YouTube Interview') key = 'YouTube Interviews';
      else if (src.sourceType === 'Instagram Reel') key = 'Instagram Reels';
      else if (src.sourceType === 'Instagram Post') key = 'Instagram Posts';
      else if (src.sourceType === 'Facebook Post') key = 'Facebook Posts';
      else if (src.sourceType === 'Meta Campaign') key = 'Meta Campaigns';
      else if (src.sourceType === 'YouTube Business Story') key = 'YouTube Editorial';
      else if (src.sourceType === 'YouTube Video') key = 'YouTube Videos';

      sourceBuckets[key].comments += 1;
      if (c.isBusinessRelevant && c.commenterId) {
        sourceBuckets[key].leads.add(c.commenterId);
      }
    });
    const leadSources = Object.entries(sourceBuckets).map(([source, data]) => ({
      source,
      leads: data.leads.size,
      comments: data.comments,
    }));

    // D. Industry Distribution
    const industryOrder = [
      'Technology',
      'Finance',
      'Healthcare',
      'Education',
      'Manufacturing',
      'Media',
      'Retail',
      'Other',
    ];
    const indMap = new Map<string, number>(industryOrder.map((k) => [k, 0]));
    filteredProfiles.forEach((p) => {
      if (indMap.has(p.industry)) {
        indMap.set(p.industry, (indMap.get(p.industry) ?? 0) + 1);
      } else {
        indMap.set('Other', (indMap.get('Other') ?? 0) + 1);
      }
    });
    const industryDistribution = Array.from(indMap.entries()).map(([industry, count]) => ({
      industry,
      count,
    }));

    // Top-performing content
    const topContent = state.contentSources
      .filter((s) => platform === 'All' || s.platform === platform)
      .map((s) => {
        const cmts = filteredComments.filter((c) => c.contentSourceId === s.id);
        return {
          id: s.id,
          title: s.title,
          platform: s.platform,
          sourceType: s.sourceType,
          comments: cmts.length,
          relevantComments: cmts.filter((c) => c.isBusinessRelevant).length,
          highIntent: cmts.filter((c) => c.businessIntent === 'High').length,
        };
      })
      .sort((a, b) => b.highIntent - a.highIntent || b.relevantComments - a.relevantComments);

    // Lead Qualification Funnel
    const leadFunnel = [
      { stage: 'Collected Comments', count: filteredComments.length },
      { stage: 'Business Relevant', count: filteredComments.filter((c) => c.isBusinessRelevant).length },
      { stage: 'Unique Profiles', count: filteredProfiles.length },
      { stage: 'Qualified Leads', count: filteredLeads.length },
      {
        stage: 'Verified Leads',
        count: filteredLeads.filter((l) => {
          const prof = state.profiles.find((p) => p.id === l.profileId);
          return prof?.verificationStatus === 'human_verified';
        }).length,
      },
      {
        stage: 'Contacted / Converted',
        count: filteredLeads.filter((l) =>
          ['Contacted', 'Interested', 'Converted'].includes(l.status),
        ).length,
      },
    ];

    // Verification Performance
    const verificationPerformance = [
      {
        status: 'Human Verified',
        count: filteredProfiles.filter((p) => p.verificationStatus === 'human_verified').length,
      },
      {
        status: 'Awaiting Review',
        count: filteredProfiles.filter((p) => p.verificationStatus === 'awaiting_review').length,
      },
      {
        status: 'AI Unverified',
        count: filteredProfiles.filter((p) => p.verificationStatus === 'unverified').length,
      },
      {
        status: 'Uncertain',
        count: filteredProfiles.filter((p) => p.verificationStatus === 'uncertain').length,
      },
      {
        status: 'Rejected',
        count: filteredProfiles.filter((p) => p.verificationStatus === 'rejected').length,
      },
    ];

    // Business lead generation by platform
    const platforms: Platform[] = ['YouTube', 'Instagram', 'Facebook', 'Meta Ads'];
    const platformLeads = platforms.map((pl) => {
      const plComments = filteredComments.filter((c) => c.platform === pl);
      const plProfiles = new Set(
        plComments.filter((c) => c.commenterId).map((c) => c.commenterId as string),
      );
      const plLeadsCount = state.leads.filter((l) => plProfiles.has(l.profileId)).length;
      return {
        platform: pl,
        totalComments: plComments.length,
        qualifiedLeads: plLeadsCount,
      };
    });

    return {
      kpis: {
        totalComments: filteredComments.length,
        uniqueProfiles: filteredProfiles.length,
        potentialBusinessLeads: filteredProfiles.filter((p) => p.isBusinessRelevant).length,
        verifiedProfessionals: filteredProfiles.filter(
          (p) => p.verificationStatus === 'human_verified' && p.isBusinessRelevant,
        ).length,
        highPriorityLeads: filteredLeads.filter((l) => l.priority === 'A').length,
      },
      commentTrend,
      professionalDistribution,
      leadSources,
      industryDistribution,
      topContent,
      leadFunnel,
      verificationPerformance,
      platformLeads,
    };
  },

  globalSearch(query: string): GlobalSearchResults {
    const q = query.trim().toLowerCase();
    if (!q) {
      return { profiles: [], identities: [], companies: [], comments: [], leads: [] };
    }
    const state = demoRepository.getState();

    const profiles = state.profiles
      .filter((p) =>
        `${p.fullName} ${p.designation} ${p.companyName} ${p.location} ${p.industry}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 5)
      .map((p) => ({
        id: p.id,
        title: p.fullName,
        subtitle: `${p.designation} · ${p.companyName}`,
        route: `/profiles/${p.id}`,
      }));

    const identities = state.socialIdentities
      .filter((s) =>
        `${s.username} ${s.displayName} ${s.platformUserId} ${s.platform}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 4)
      .map((s) => ({
        id: s.id,
        title: `${s.displayName} (${s.username})`,
        subtitle: `${s.platform} · ${s.matchStatus}`,
        route: s.personProfileId ? `/profiles/${s.personProfileId}` : `/comments?identityId=${s.id}`,
      }));

    const companies = state.companies
      .filter((c) =>
        `${c.name} ${c.industry} ${c.location}`.toLowerCase().includes(q),
      )
      .slice(0, 4)
      .map((c) => ({
        id: c.id,
        title: c.name,
        subtitle: `${c.industry} · ${c.location}`,
        route: `/companies/${c.id}`,
      }));

    const comments = state.comments
      .filter((c) => c.commentText.toLowerCase().includes(q))
      .slice(0, 4)
      .map((c) => ({
        id: c.id,
        title: c.commentText.slice(0, 72) + (c.commentText.length > 72 ? '…' : ''),
        subtitle: `${c.platform} · ${c.category ?? 'Awaiting AI'}`,
        route: `/comments?commentId=${c.id}`,
      }));

    const leads = state.leads
      .filter((l) => {
        const p = state.profiles.find((pr) => pr.id === l.profileId);
        return `${p?.fullName ?? ''} ${p?.companyName ?? ''} ${l.suggestedChanneliamTrack}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 4)
      .map((l) => {
        const p = state.profiles.find((pr) => pr.id === l.profileId);
        return {
          id: l.id,
          title: p?.fullName ?? l.profileId,
          subtitle: `Priority ${l.priority} · ${l.status} · ${l.crmSyncStatus}`,
          route: '/leads',
        };
      });

    return { profiles, identities, companies, comments, leads };
  },
};

export const workspaceService = {
  getNotifications(): NotificationItem[] {
    return demoRepository.getState().notifications;
  },

  markNotificationRead(id: string): void {
    demoRepository.update((draft) => {
      const target = draft.notifications.find((n) => n.id === id);
      if (target) target.read = true;
    });
  },

  markAllNotificationsRead(): void {
    demoRepository.update((draft) => {
      draft.notifications.forEach((n) => {
        n.read = true;
      });
    });
  },

  getIntegrations(): IntegrationItem[] {
    return demoRepository.getState().integrations;
  },

  getSettings(): WorkspaceSettings {
    return demoRepository.getState().settings;
  },

  updateSettings(updates: Partial<WorkspaceSettings>): WorkspaceSettings {
    let result!: WorkspaceSettings;
    demoRepository.update((draft) => {
      draft.settings = { ...draft.settings, ...updates };
      result = { ...draft.settings };
    });
    return result;
  },

  resetDemoData(): void {
    demoRepository.resetDemoData();
  },
};
