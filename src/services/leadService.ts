import {
  CRMContactRecord,
  CRMSyncStatus,
  LeadPriority,
  LeadStatus,
  QualifiedLead,
  ResearchJob,
  ResearchJobStatus,
} from '../types';
import { demoRepository } from './demoRepository';
import { createId } from '../utils/ids';
import { CURRENT_ANALYST } from '../data/demoAssets';

export interface CRMDuplicateCheckResult {
  isDuplicate: boolean;
  existingContact?: CRMContactRecord;
  reason?: string;
}

export interface IQualifiedLeadService {
  listAll(): QualifiedLead[];
  getById(id: string): QualifiedLead | undefined;
  getByProfileId(profileId: string): QualifiedLead | undefined;
  createOrGetLeadFromProfile(profileId: string, suggestedTrack?: string): {
    lead: QualifiedLead;
    created: boolean;
  };
  updateStatus(leadId: string, status: LeadStatus): QualifiedLead | undefined;
  updatePriority(leadId: string, priority: LeadPriority): QualifiedLead | undefined;
  assignLead(leadId: string, assignee: string): QualifiedLead | undefined;
  addNote(leadId: string, content: string): QualifiedLead | undefined;
}

export interface ICRMSyncService {
  listExistingContacts(): CRMContactRecord[];
  checkDuplicate(leadId: string): CRMDuplicateCheckResult;
  approveForCrmTransfer(leadId: string): {
    status: CRMSyncStatus;
    message: string;
    existingContact?: CRMContactRecord;
  };
  linkToExistingCrmContact(leadId: string, crmId: string): QualifiedLead | undefined;
}

export interface IResearchJobService {
  listAll(): ResearchJob[];
  getPipelineCounts(): {
    collectedComments: number;
    classifiedComments: number;
    uniqueIdentities: number;
    relevantFiltered: number;
    researchActiveOrDone: number;
    evidenceItems: number;
    awaitingVerification: number;
  };
  runDemoJob(jobId: string): ResearchJob | undefined;
  retryFailedJob(jobId: string): ResearchJob | undefined;
  enqueueProfileResearch(profileId: string): ResearchJob;
}

function derivePriority(profScore: number, oppScore: number): LeadPriority {
  if (oppScore >= 85 && profScore >= 85) return 'A';
  if (oppScore >= 72 || profScore >= 78) return 'B';
  if (oppScore >= 50) return 'C';
  return 'D';
}

export const leadService: IQualifiedLeadService = {
  listAll() {
    return demoRepository.getState().leads;
  },

  getById(id) {
    return demoRepository.getState().leads.find((l) => l.id === id);
  },

  getByProfileId(profileId) {
    return demoRepository.getState().leads.find((l) => l.profileId === profileId);
  },

  createOrGetLeadFromProfile(profileId, suggestedTrack) {
    const existing = demoRepository
      .getState()
      .leads.find((l) => l.profileId === profileId);
    if (existing) {
      return { lead: existing, created: false };
    }

    const now = new Date().toISOString();
    let createdLead!: QualifiedLead;

    demoRepository.update((draft) => {
      const profile = draft.profiles.find((p) => p.id === profileId);
      const profScore = profile?.professionalScore ?? 50;
      const oppScore = profile?.opportunityScore ?? 60;
      const confScore = profile?.evidenceConfidence ?? 50;

      createdLead = {
        id: createId('lead'),
        profileId,
        professionalScore: profScore,
        opportunityScore: oppScore,
        evidenceConfidence: confScore,
        priority: derivePriority(profScore, oppScore),
        status:
          profile?.verificationStatus === 'human_verified'
            ? 'Qualified'
            : 'Awaiting Verification',
        crmSyncStatus: 'Not Synced',
        assignedTo: CURRENT_ANALYST.name,
        suggestedChanneliamTrack:
          suggestedTrack ||
          profile?.intelligenceSummary.recommendedFollowUp ||
          'Business Intelligence Follow-Up',
        notes: [
          {
            id: createId('ln'),
            author: CURRENT_ANALYST.name,
            content: 'Promoted to Qualified Leads from Audience Intelligence workspace.',
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      draft.leads.unshift(createdLead);

      draft.notifications.unshift({
        id: createId('notif'),
        title: `New lead added: ${profile?.fullName ?? profileId}`,
        description: `Priority ${createdLead.priority} · Opp ${oppScore} / Prof ${profScore} / Conf ${confScore}%`,
        category: 'lead',
        targetRoute: '/leads',
        createdAt: now,
        read: false,
      });
    });

    return { lead: createdLead, created: true };
  },

  updateStatus(leadId, status) {
    let updated: QualifiedLead | undefined;
    demoRepository.update((draft) => {
      const lead = draft.leads.find((l) => l.id === leadId);
      if (!lead) return;
      lead.status = status;
      lead.updatedAt = new Date().toISOString();
      updated = { ...lead };
    });
    return updated;
  },

  updatePriority(leadId, priority) {
    let updated: QualifiedLead | undefined;
    demoRepository.update((draft) => {
      const lead = draft.leads.find((l) => l.id === leadId);
      if (!lead) return;
      lead.priority = priority;
      lead.updatedAt = new Date().toISOString();
      updated = { ...lead };
    });
    return updated;
  },

  assignLead(leadId, assignee) {
    let updated: QualifiedLead | undefined;
    demoRepository.update((draft) => {
      const lead = draft.leads.find((l) => l.id === leadId);
      if (!lead) return;
      lead.assignedTo = assignee;
      lead.updatedAt = new Date().toISOString();
      updated = { ...lead };
    });
    return updated;
  },

  addNote(leadId, content) {
    let updated: QualifiedLead | undefined;
    demoRepository.update((draft) => {
      const lead = draft.leads.find((l) => l.id === leadId);
      if (!lead) return;
      const now = new Date().toISOString();
      lead.notes.unshift({
        id: createId('ln'),
        author: CURRENT_ANALYST.name,
        content: content.trim(),
        createdAt: now,
      });
      lead.updatedAt = now;
      updated = { ...lead };
    });
    return updated;
  },
};

export const crmSyncService: ICRMSyncService = {
  listExistingContacts() {
    return demoRepository.getState().crmContacts;
  },

  checkDuplicate(leadId) {
    const state = demoRepository.getState();
    const lead = state.leads.find((l) => l.id === leadId);
    if (!lead) return { isDuplicate: false };

    const profile = state.profiles.find((p) => p.id === lead.profileId);
    if (!profile) return { isDuplicate: false };

    const linkedHandles = state.socialIdentities
      .filter((s) => s.personProfileId === profile.id)
      .map((s) => s.username.toLowerCase());

    const match = state.crmContacts.find((c) => {
      if (c.profileId && c.profileId === profile.id) return true;
      const sameNameAndCompany =
        c.fullName.toLowerCase() === profile.fullName.toLowerCase() &&
        c.companyName.toLowerCase() === profile.companyName.toLowerCase();
      if (sameNameAndCompany) return true;
      return c.linkedHandles.some((h) => linkedHandles.includes(h.toLowerCase()));
    });

    if (match) {
      return {
        isDuplicate: true,
        existingContact: match,
        reason: `Matches existing CRM contact ${match.crmId} (${match.fullName} · ${match.companyName}). Automatic duplicate creation blocked.`,
      };
    }

    return { isDuplicate: false };
  },

  approveForCrmTransfer(leadId) {
    const state = demoRepository.getState();
    const lead = state.leads.find((l) => l.id === leadId);
    if (!lead) {
      return { status: 'Sync Failed', message: 'Lead record not found.' };
    }

    const profile = state.profiles.find((p) => p.id === lead.profileId);
    if (
      state.settings.requireHumanVerificationBeforeCrm &&
      profile?.verificationStatus !== 'human_verified'
    ) {
      return {
        status: lead.crmSyncStatus,
        message: 'Human verification is required before approving a lead for CRM transfer.',
      };
    }

    const dup = this.checkDuplicate(leadId);
    const now = new Date().toISOString();

    if (dup.isDuplicate && dup.existingContact) {
      demoRepository.update((draft) => {
        const target = draft.leads.find((l) => l.id === leadId);
        if (!target) return;
        target.crmSyncStatus = 'Duplicate Detected';
        target.crmDuplicateReason = dup.reason;
        target.crmExternalId = dup.existingContact?.crmId;
        target.updatedAt = now;
      });
      return {
        status: 'Duplicate Detected',
        message: dup.reason || 'Existing CRM contact detected; duplicate prevented.',
        existingContact: dup.existingContact,
      };
    }

    demoRepository.update((draft) => {
      const target = draft.leads.find((l) => l.id === leadId);
      if (!target) return;
      target.crmSyncStatus = 'Approved for CRM';
      target.crmApprovedBy = CURRENT_ANALYST.name;
      target.crmApprovedAt = now;
      target.crmDuplicateReason = undefined;
      target.updatedAt = now;
    });

    return {
      status: 'Approved for CRM',
      message: `Approved for CRM transfer by ${CURRENT_ANALYST.name}. Ready for Phase 2 backend sync.`,
    };
  },

  linkToExistingCrmContact(leadId, crmId) {
    let updated: QualifiedLead | undefined;
    demoRepository.update((draft) => {
      const target = draft.leads.find((l) => l.id === leadId);
      if (!target) return;
      const now = new Date().toISOString();
      target.crmSyncStatus = 'Synced';
      target.crmExternalId = crmId;
      target.crmDuplicateReason = undefined;
      target.crmApprovedBy = CURRENT_ANALYST.name;
      target.crmApprovedAt = now;
      target.updatedAt = now;
      updated = { ...target };
    });
    return updated;
  },
};

export const researchJobService: IResearchJobService = {
  listAll() {
    return [...demoRepository.getState().researchJobs].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  },

  getPipelineCounts() {
    const state = demoRepository.getState();
    return {
      collectedComments: state.comments.length,
      classifiedComments: state.comments.filter(
        (c) => c.processingStatus !== 'Filtered Out' && c.processingStatus !== 'Pending Classification',
      ).length,
      uniqueIdentities: state.socialIdentities.length,
      relevantFiltered: state.profiles.filter((p) => p.isBusinessRelevant).length,
      researchActiveOrDone: state.researchJobs.length,
      evidenceItems: state.evidence.length,
      awaitingVerification: state.profiles.filter(
        (p) => p.verificationStatus === 'awaiting_review',
      ).length,
    };
  },

  runDemoJob(jobId) {
    let result: ResearchJob | undefined;
    const now = new Date().toISOString();

    demoRepository.update((draft) => {
      const job = draft.researchJobs.find((j) => j.id === jobId);
      if (!job) return;
      const profile = draft.profiles.find((p) => p.id === job.profileId);

      job.attempts += 1;
      job.lastError = undefined;
      job.sourcesChecked = [
        'Public social profile information',
        'Company websites',
        'Public professional directories',
      ];
      job.currentStage = 'Verification queue';

      const hasCompany =
        profile &&
        profile.companyName !== 'Unknown' &&
        !profile.companyName.startsWith('Not Applicable');

      const nextStatus: ResearchJobStatus = hasCompany
        ? 'Research completed'
        : 'Manual review required';

      job.status = nextStatus;
      job.evidenceExtractedCount += 1;
      job.updatedAt = now;

      job.history.unshift({
        id: createId('rh'),
        timestamp: now,
        stage: 'Verification queue',
        status: nextStatus,
        message: hasCompany
          ? `Demo research extracted leadership reference for ${profile?.fullName}. Routed to Human Verification Queue.`
          : `Demo research found no public leadership directory for ${profile?.fullName}. Designation kept Unknown; flagged Manual review required.`,
        evidenceAdded: 1,
      });

      if (profile) {
        draft.evidence.unshift({
          id: createId('ev-job'),
          profileId: profile.id,
          attributeName: hasCompany ? 'Company & Role Corroboration' : 'Public Bio Scan',
          extractedValue: hasCompany
            ? `${profile.designation} at ${profile.companyName}`
            : 'Unconfirmed — Manual Research Needed',
          evidenceUrl:
            profile.website ||
            profile.socialLinks[0]?.url ||
            'https://directory-demo.example/research-queue',
          sourceType: hasCompany
            ? 'Company websites'
            : 'Public social profile information',
          extractedDescription: hasCompany
            ? `Simulated research job ${job.id} extracted public leadership record. AI inference only — awaiting human sign-off.`
            : `Simulated research job ${job.id} did not invent an unverified title. Analyst review or user-supplied URL requested.`,
          confidence: hasCompany ? 81 : 40,
          verificationStatus: 'awaiting_review',
          origin: 'ai_inference',
          researchTimestamp: now,
        });

        if (profile.verificationStatus === 'unverified') {
          profile.verificationStatus = 'awaiting_review';
        }
      }

      result = { ...job };
    });

    return result;
  },

  retryFailedJob(jobId) {
    return this.runDemoJob(jobId);
  },

  enqueueProfileResearch(profileId) {
    const now = new Date().toISOString();
    let created!: ResearchJob;

    demoRepository.update((draft) => {
      const existing = draft.researchJobs.find((j) => j.profileId === profileId);
      if (existing) {
        existing.status = 'Research pending';
        existing.currentStage = 'Profile research';
        existing.updatedAt = now;
        existing.history.unshift({
          id: createId('rh'),
          timestamp: now,
          stage: 'Profile research',
          status: 'Research pending',
          message: `Re-queued for research by ${CURRENT_ANALYST.name}.`,
        });
        created = { ...existing };
        return;
      }

      const identity = draft.socialIdentities.find((i) => i.personProfileId === profileId);
      const comment = draft.comments.find((c) => c.commenterId === profileId);
      created = {
        id: createId('rj'),
        profileId,
        socialIdentityId: identity?.id ?? null,
        triggerCommentId: comment?.id ?? null,
        status: 'Research pending',
        currentStage: 'Business relevance filtering',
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
            stage: 'Business relevance filtering',
            status: 'Research pending',
            message: `Queued for selective profile research by ${CURRENT_ANALYST.name}.`,
          },
        ],
      };
      draft.researchJobs.unshift(created);
    });

    return created;
  },
};
