import {
  EvidenceSourceType,
  Industry,
  PaginatedResult,
  PaginationParams,
  PersonProfile,
  Platform,
  ProfessionalCategory,
  ProfessionalEvidence,
  SortParams,
  VerificationLogEntry,
  VerificationStatus,
} from '../types';
import { demoRepository } from './demoRepository';
import { createId } from '../utils/ids';
import { toSafeExternalUrl } from '../utils/url';
import { CURRENT_ANALYST } from '../data/demoAssets';

export interface ProfileFilterParams {
  search?: string;
  designation?: ProfessionalCategory | 'All';
  company?: string;
  industry?: Industry | 'All';
  location?: string;
  platform?: Platform | 'All';
  minProfessionalScore?: number;
  minOpportunityScore?: number;
  minEvidenceConfidence?: number;
  verificationStatus?: VerificationStatus | 'All';
}

export type ProfileSortField =
  | 'fullName'
  | 'professionalScore'
  | 'opportunityScore'
  | 'evidenceConfidence'
  | 'totalComments'
  | 'latestInteraction';

export interface IPersonProfileService {
  query(
    filters: ProfileFilterParams,
    pagination: PaginationParams,
    sort: SortParams<ProfileSortField>,
  ): PaginatedResult<PersonProfile>;
  listAll(): PersonProfile[];
  getById(id: string): PersonProfile | undefined;
  getMetrics(): {
    totalProfiles: number;
    ceosAndMds: number;
    founders: number;
    investors: number;
    seniorProfessionals: number;
    awaitingVerification: number;
  };
  updateProfile(
    id: string,
    updates: Partial<
      Pick<
        PersonProfile,
        | 'fullName'
        | 'designation'
        | 'professionalCategory'
        | 'companyName'
        | 'industry'
        | 'location'
        | 'website'
        | 'isBusinessRelevant'
        | 'leadPriority'
      >
    >,
  ): PersonProfile | undefined;
  addResearchNote(profileId: string, note: string, url?: string): void;
  runSimulatedProfileResearch(profileId: string): ProfessionalEvidence;
}

export interface IEvidenceService {
  getByProfileId(profileId: string): ProfessionalEvidence[];
  addEvidence(
    profileId: string,
    payload: {
      attributeName: string;
      extractedValue: string;
      evidenceUrl: string;
      sourceType: EvidenceSourceType;
      extractedDescription: string;
      confidence: number;
    },
  ): ProfessionalEvidence;
  verifyEvidenceItem(evidenceId: string, status: VerificationStatus): void;
}

export interface IVerificationService {
  getQueue(): PersonProfile[];
  getHistory(): VerificationLogEntry[];
  reviewProfile(
    profileId: string,
    action: 'Approved' | 'Rejected' | 'Marked Uncertain' | 'Requested Research',
    note?: string,
  ): PersonProfile | undefined;
}

export const personProfileService: IPersonProfileService = {
  listAll() {
    return demoRepository.getState().profiles;
  },

  getById(id: string) {
    return demoRepository.getState().profiles.find((p) => p.id === id);
  },

  getMetrics() {
    const profiles = demoRepository.getState().profiles;
    return {
      totalProfiles: profiles.length,
      ceosAndMds: profiles.filter((p) =>
        ['CEO', 'Managing Director', 'Chairman'].includes(p.professionalCategory),
      ).length,
      founders: profiles.filter((p) =>
        ['Founder', 'Co-founder', 'Entrepreneur'].includes(p.professionalCategory),
      ).length,
      investors: profiles.filter((p) => p.professionalCategory === 'Investor').length,
      seniorProfessionals: profiles.filter((p) =>
        [
          'Director',
          'CTO',
          'CFO',
          'COO',
          'CXO',
          'Vice President',
          'General Manager',
          'Senior Executive',
        ].includes(p.professionalCategory),
      ).length,
      awaitingVerification: profiles.filter(
        (p) => p.verificationStatus === 'awaiting_review',
      ).length,
    };
  },

  query(filters, pagination, sort) {
    const q = (filters.search ?? '').trim().toLowerCase();
    const companyFilter = (filters.company ?? '').trim().toLowerCase();
    const locationFilter = (filters.location ?? '').trim().toLowerCase();

    const filtered = demoRepository.getState().profiles.filter((p) => {
      if (q) {
        const hay = `${p.fullName} ${p.username} ${p.designation} ${p.companyName} ${p.location} ${p.industry}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (
        filters.designation &&
        filters.designation !== 'All' &&
        p.professionalCategory !== filters.designation
      ) {
        return false;
      }
      if (companyFilter && !p.companyName.toLowerCase().includes(companyFilter)) {
        return false;
      }
      if (
        filters.industry &&
        filters.industry !== 'All' &&
        p.industry !== filters.industry
      ) {
        return false;
      }
      if (locationFilter && !p.location.toLowerCase().includes(locationFilter)) {
        return false;
      }
      if (
        filters.platform &&
        filters.platform !== 'All' &&
        !p.platforms.includes(filters.platform)
      ) {
        return false;
      }
      if (
        typeof filters.minProfessionalScore === 'number' &&
        p.professionalScore < filters.minProfessionalScore
      ) {
        return false;
      }
      if (
        typeof filters.minOpportunityScore === 'number' &&
        p.opportunityScore < filters.minOpportunityScore
      ) {
        return false;
      }
      if (
        typeof filters.minEvidenceConfidence === 'number' &&
        p.evidenceConfidence < filters.minEvidenceConfidence
      ) {
        return false;
      }
      if (
        filters.verificationStatus &&
        filters.verificationStatus !== 'All' &&
        p.verificationStatus !== filters.verificationStatus
      ) {
        return false;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sort.field) {
        case 'fullName':
          cmp = a.fullName.localeCompare(b.fullName);
          break;
        case 'professionalScore':
          cmp = a.professionalScore - b.professionalScore;
          break;
        case 'opportunityScore':
          cmp = a.opportunityScore - b.opportunityScore;
          break;
        case 'evidenceConfidence':
          cmp = a.evidenceConfidence - b.evidenceConfidence;
          break;
        case 'totalComments':
          cmp = a.totalComments - b.totalComments;
          break;
        case 'latestInteraction':
          cmp =
            new Date(a.latestInteraction).getTime() -
            new Date(b.latestInteraction).getTime();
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

  updateProfile(id, updates) {
    if (updates.website !== undefined) {
      updates = { ...updates, website: toSafeExternalUrl(updates.website) };
    }
    let result: PersonProfile | undefined;
    demoRepository.update((draft) => {
      const profile = draft.profiles.find((p) => p.id === id);
      if (!profile) return;
      Object.assign(profile, updates);

      // Log edit in verification history
      draft.verificationHistory.unshift({
        id: createId('vl'),
        profileId: profile.id,
        profileName: profile.fullName,
        action: 'Edited',
        previousStatus: profile.verificationStatus,
        newStatus: profile.verificationStatus,
        reviewer: CURRENT_ANALYST.name,
        note: `Updated profile fields (${Object.keys(updates).join(', ')}).`,
        timestamp: new Date().toISOString(),
      });

      result = { ...profile };
    });
    return result;
  },

  addResearchNote(profileId, note, url) {
    const safeUrl = toSafeExternalUrl(url);
    demoRepository.update((draft) => {
      const profile = draft.profiles.find((p) => p.id === profileId);
      if (!profile) return;
      const now = new Date().toISOString();
      profile.researchNotes.unshift({
        id: createId('rn'),
        url: safeUrl,
        note: note.trim(),
        addedBy: CURRENT_ANALYST.name,
        createdAt: now,
      });

      if (safeUrl) {
        draft.evidence.unshift({
          id: createId('ev'),
          profileId,
          attributeName: 'Analyst Research Reference',
          extractedValue: note.trim().slice(0, 72),
          evidenceUrl: safeUrl,
          sourceType: 'User-supplied URLs',
          extractedDescription: note.trim(),
          confidence: 85,
          verificationStatus: 'awaiting_review',
          origin: 'user_supplied',
          researchTimestamp: now,
        });
      }
    });
  },

  runSimulatedProfileResearch(profileId) {
    const now = new Date().toISOString();
    let created!: ProfessionalEvidence;

    demoRepository.update((draft) => {
      const profile = draft.profiles.find((p) => p.id === profileId);
      if (!profile) return;

      const hasKnownCompany =
        profile.companyName !== 'Unknown' &&
        !profile.companyName.startsWith('Not Applicable');

      created = {
        id: createId('ev-sim'),
        profileId,
        attributeName: hasKnownCompany ? 'Public Leadership Cross-Check' : 'Public Social Bio Scan',
        extractedValue: hasKnownCompany
          ? `${profile.designation} · ${profile.companyName} (Demo Simulation)`
          : 'No verifiable corporate leadership page found (kept Unknown)',
        evidenceUrl:
          profile.website ||
          profile.socialLinks[0]?.url ||
          'https://directory-demo.example/simulated-lookup',
        sourceType: hasKnownCompany
          ? 'Public professional directories'
          : 'Public social profile information',
        extractedDescription: hasKnownCompany
          ? `Simulated frontend demonstration check corroborated public leadership mentions for ${profile.fullName}. Marked AI Inferred — requires human verification.`
          : `Simulated frontend demonstration check found insufficient public corporate evidence; designation remains Unknown per no-invention safeguard.`,
        confidence: hasKnownCompany ? Math.min(92, Math.max(76, profile.evidenceConfidence + 4)) : 38,
        verificationStatus: 'awaiting_review',
        origin: 'ai_inference',
        researchTimestamp: now,
      };

      draft.evidence.unshift(created);

      // Update evidenceConfidence independently — NEVER auto-mark as human_verified!
      if (hasKnownCompany) {
        profile.evidenceConfidence = Math.min(94, Math.max(profile.evidenceConfidence, created.confidence));
        if (profile.verificationStatus === 'unverified' || profile.verificationStatus === 'uncertain') {
          profile.verificationStatus = 'awaiting_review';
        }
      }

      // Sync with Research Queue history
      const existingJob = draft.researchJobs.find((j) => j.profileId === profileId);
      if (existingJob) {
        existingJob.attempts += 1;
        existingJob.status = hasKnownCompany ? 'Research completed' : 'Manual review required';
        existingJob.currentStage = 'Verification queue';
        existingJob.evidenceExtractedCount += 1;
        existingJob.updatedAt = now;
        existingJob.history.unshift({
          id: createId('rh'),
          timestamp: now,
          stage: 'Verification queue',
          status: existingJob.status,
          message: `Demo research run completed by ${CURRENT_ANALYST.name}. Added 1 AI-inferred evidence entry awaiting review.`,
          evidenceAdded: 1,
        });
      }
    });

    return created;
  },
};

export const evidenceService: IEvidenceService = {
  getByProfileId(profileId) {
    return demoRepository
      .getState()
      .evidence.filter((e) => e.profileId === profileId)
      .sort(
        (a, b) =>
          new Date(b.researchTimestamp).getTime() -
          new Date(a.researchTimestamp).getTime(),
      );
  },

  addEvidence(profileId, payload) {
    const now = new Date().toISOString();
    const record: ProfessionalEvidence = {
      id: createId('ev'),
      profileId,
      attributeName: payload.attributeName,
      extractedValue: payload.extractedValue,
      evidenceUrl: toSafeExternalUrl(payload.evidenceUrl) ?? '',
      sourceType: payload.sourceType,
      extractedDescription: payload.extractedDescription,
      confidence: payload.confidence,
      verificationStatus: 'awaiting_review',
      origin: payload.sourceType === 'User-supplied URLs' ? 'user_supplied' : 'ai_inference',
      researchTimestamp: now,
    };

    demoRepository.update((draft) => {
      draft.evidence.unshift(record);
    });
    return record;
  },

  verifyEvidenceItem(evidenceId, status) {
    demoRepository.update((draft) => {
      const ev = draft.evidence.find((e) => e.id === evidenceId);
      if (!ev) return;
      ev.verificationStatus = status;
      if (status === 'human_verified') {
        ev.origin = 'human_verified';
      }
    });
  },
};

export const verificationService: IVerificationService = {
  getQueue() {
    return demoRepository
      .getState()
      .profiles.filter(
        (p) =>
          p.verificationStatus === 'awaiting_review' ||
          p.verificationStatus === 'uncertain',
      )
      .sort((a, b) => {
        if (a.verificationStatus !== b.verificationStatus) {
          return a.verificationStatus === 'awaiting_review' ? -1 : 1;
        }
        return b.opportunityScore - a.opportunityScore;
      });
  },

  getHistory() {
    return demoRepository.getState().verificationHistory;
  },

  reviewProfile(profileId, action, note) {
    let updatedProfile: PersonProfile | undefined;
    const now = new Date().toISOString();

    demoRepository.update((draft) => {
      const profile = draft.profiles.find((p) => p.id === profileId);
      if (!profile) return;

      const prev = profile.verificationStatus;
      let next: VerificationStatus = prev;

      if (action === 'Approved') {
        next = 'human_verified';
        profile.verifiedBy = CURRENT_ANALYST.name;
        profile.verifiedAt = now;
                // Mark associated evidence as human_verified
        draft.evidence.forEach((ev) => {
          if (ev.profileId === profileId && ev.verificationStatus === 'awaiting_review') {
            ev.verificationStatus = 'human_verified';
            ev.origin = 'human_verified';
          }
        });
        // Update linked lead if awaiting verification
        draft.leads.forEach((lead) => {
          if (lead.profileId === profileId) {
            lead.evidenceConfidence = profile.evidenceConfidence;
            if (lead.status === 'Awaiting Verification') {
              lead.status = 'Qualified';
              lead.updatedAt = now;
            }
          }
        });
      } else if (action === 'Rejected') {
        next = 'rejected';
        profile.isBusinessRelevant = false;
        draft.leads.forEach((lead) => {
          if (lead.profileId === profileId) {
            lead.status = 'Rejected';
            lead.updatedAt = now;
          }
        });
      } else if (action === 'Marked Uncertain') {
        next = 'uncertain';
      } else if (action === 'Requested Research') {
        next = 'awaiting_review';
        const existingJob = draft.researchJobs.find((j) => j.profileId === profileId);
        if (existingJob) {
          existingJob.status = 'Research pending';
          existingJob.currentStage = 'Profile research';
          existingJob.updatedAt = now;
          existingJob.history.unshift({
            id: createId('rh'),
            timestamp: now,
            stage: 'Profile research',
            status: 'Research pending',
            message: `Additional research requested from Verification Queue by ${CURRENT_ANALYST.name}.`,
          });
        } else {
          const identity = draft.socialIdentities.find((i) => i.personProfileId === profileId);
          const comment = draft.comments.find((c) => c.commenterId === profileId);
          draft.researchJobs.unshift({
            id: createId('rj'),
            profileId,
            socialIdentityId: identity?.id ?? null,
            triggerCommentId: comment?.id ?? null,
            status: 'Research pending',
            currentStage: 'Profile research',
            businessRelevancePassed: true,
            attempts: 0,
            sourcesChecked: [],
            evidenceExtractedCount: 0,
            createdAt: now,
            updatedAt: now,
            history: [
              {
                id: createId('rh'),
                timestamp: now,
                stage: 'Profile research',
                status: 'Research pending',
                message: `Queued by ${CURRENT_ANALYST.name} from Verification Queue for deeper evidence check.`,
              },
            ],
          });
        }
      }

      profile.verificationStatus = next;

      draft.verificationHistory.unshift({
        id: createId('vl'),
        profileId: profile.id,
        profileName: profile.fullName,
        action,
        previousStatus: prev,
        newStatus: next,
        reviewer: CURRENT_ANALYST.name,
        note:
          note?.trim() ||
          `Reviewer executed "${action}" for ${profile.fullName}.`,
        timestamp: now,
      });

      draft.notifications.unshift({
        id: createId('notif'),
        title: `Profile ${action.toLowerCase()}: ${profile.fullName}`,
        description: `Verification status updated to ${next.replace('_', ' ')} by ${CURRENT_ANALYST.name}.`,
        category: 'verification',
        targetRoute: `/profiles/${profile.id}`,
        createdAt: now,
        read: false,
      });

      updatedProfile = { ...profile };
    });

    return updatedProfile;
  },
};
