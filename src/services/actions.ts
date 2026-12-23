/**
 * Every write the pages make goes through this file.
 *
 *   demo mode (default)  → the existing in-browser services, unchanged behaviour.
 *   supabase mode        → src/backend/api.ts: approved workflow functions or
 *                          column-granted table writes, followed by TanStack Query
 *                          invalidation of the affected data.
 *
 * The Supabase module is imported lazily so demo builds never load it. Role
 * checks in the pages (usePermissions) only hide or disable controls; the
 * database (RLS, column grants, workflow functions) makes the real decision.
 */
import { useCallback, useState } from 'react';
import { dataSource } from '../lib/runtimeConfig';
import { useToast } from '../components/common/ToastProvider';
import { AppError, toAppError } from '../backend/errors';
import { commentService, contentSourceService } from './commentService';
import { companyService } from './companyService';
import { crmSyncService, leadService, researchJobService } from './leadService';
import { evidenceService, personProfileService, verificationService } from './profileService';
import { socialIdentityService } from './socialIdentityService';
import { workspaceService } from './analyticsService';
import type {
  CRMContactRecord,
  CRMSyncStatus,
  ContentSource,
  LeadStatus,
  ProfessionalEvidence,
  VerificationStatus,
} from '../types';
import type { WorkspaceSettings } from './demoRepository';

export const isLive = dataSource === 'supabase';
const live = () => import('../backend/api');

/** Fired when a write fails because the session expired; LiveDataProvider handles it. */
export const AUTH_EXPIRED_EVENT = 'channeliam:auth-expired';

type ProfileEdit = Parameters<typeof personProfileService.updateProfile>[1];
type ReviewAction = 'Approved' | 'Rejected' | 'Marked Uncertain' | 'Requested Research';
type SourcePayload = Parameters<typeof contentSourceService.addSource>[0];
type SourceEdit = Parameters<typeof contentSourceService.updateSource>[1];

function demoOnly(feature: string): never {
  throw new AppError('invalid', `${feature} is only available in demo mode.`);
}

export const actions = {
  // ---------------------------------------------------------------- comments
  async setCommentRelevance(commentId: string, relevant: boolean): Promise<void> {
    if (!isLive) {
      commentService.setRelevance(commentId, relevant);
      return;
    }
    await (await live()).setCommentRelevance(commentId, relevant);
  },

  /** Live only: loads the comments of one video that are older than the loaded ones. */
  async loadSourceComments(sourceId: string): Promise<void> {
    if (isLive) await (await live()).loadSourceComments(sourceId);
  },

  /** Live only (owners and admins): deletes a commenter for good. */
  async eraseCommenter(identityId: string, profileId: string | null): Promise<void> {
    if (!isLive) throw new AppError('invalid', 'Erasing a commenter is only available with live data.');
    await (await live()).eraseCommenter(identityId, profileId);
  },

  // ---------------------------------------------------------------- content sources
  async addContentSource(payload: SourcePayload): Promise<void> {
    if (!isLive) {
      contentSourceService.addSource(payload);
      return;
    }
    await (await live()).addContentSource(payload);
  },

  async updateContentSource(id: string, updates: SourceEdit): Promise<void> {
    if (!isLive) {
      if (!contentSourceService.updateSource(id, updates)) throw new AppError('notFound', 'Source not found.');
      return;
    }
    await (await live()).updateContentSource(id, updates);
  },

  /** Active ⇄ Disabled, as in the demo. Returns the new status. */
  async toggleSourceStatus(source: ContentSource): Promise<ContentSource['collectionStatus']> {
    if (!isLive) {
      const updated = contentSourceService.toggleSourceStatus(source.id);
      if (!updated) throw new AppError('notFound', 'Source not found.');
      return updated.collectionStatus;
    }
    const next = source.collectionStatus === 'Disabled' ? 'Active' : 'Disabled';
    await (await live()).updateContentSource(source.id, { collectionStatus: next });
    return next;
  },

  // ---------------------------------------------------------------- companies
  async addCompanyResearch(companyId: string, summary: string, sourceUrl?: string): Promise<void> {
    if (!isLive) {
      companyService.addResearchEntry(companyId, summary, sourceUrl);
      return;
    }
    await (await live()).addCompanyResearch(companyId, summary, sourceUrl);
  },

  // ---------------------------------------------------------------- profiles & evidence
  async updateProfile(id: string, updates: ProfileEdit): Promise<void> {
    if (!isLive) {
      if (!personProfileService.updateProfile(id, updates)) throw new AppError('notFound', 'Profile not found.');
      return;
    }
    await (await live()).updateProfile(id, updates);
  },

  async reviewProfile(profileId: string, action: ReviewAction, note?: string): Promise<void> {
    if (!isLive) {
      if (!verificationService.reviewProfile(profileId, action, note)) throw new AppError('notFound', 'Profile not found.');
      return;
    }
    await (await live()).reviewProfile(profileId, action, note);
  },

  async addProfileResearchNote(profileId: string, note: string, url?: string): Promise<void> {
    if (!isLive) {
      personProfileService.addResearchNote(profileId, note, url);
      return;
    }
    await (await live()).addProfileResearchNote(profileId, note, url);
  },

  /**
   * Demo: runs the simulated research step and returns the new evidence.
   * Live: queues a research job (the AI worker is not built yet, so nothing is
   * invented); returns the job id.
   */
  async requestProfileResearch(
    profileId: string,
  ): Promise<{ kind: 'simulated'; evidence: ProfessionalEvidence } | { kind: 'queued'; jobId: string }> {
    if (!isLive) {
      return { kind: 'simulated', evidence: personProfileService.runSimulatedProfileResearch(profileId) };
    }
    return { kind: 'queued', jobId: await (await live()).enqueueResearch(profileId) };
  },

  async verifyEvidence(evidenceId: string, status: VerificationStatus): Promise<void> {
    if (!isLive) {
      evidenceService.verifyEvidenceItem(evidenceId, status);
      return;
    }
    await (await live()).verifyEvidence(evidenceId, status);
  },

  // ---------------------------------------------------------------- identities
  async linkIdentity(identityId: string, profileId: string, mode: 'Confirmed' | 'Manually linked', note?: string): Promise<void> {
    if (!isLive) {
      if (!socialIdentityService.linkIdentityToProfile(identityId, profileId, mode, note)) {
        throw new AppError('notFound', 'Identity or profile not found.');
      }
      return;
    }
    await (await live()).linkIdentity(identityId, profileId, mode, note);
  },

  async unlinkIdentity(identityId: string, reason?: string): Promise<void> {
    if (!isLive) {
      if (!socialIdentityService.unlinkIdentity(identityId, reason)) throw new AppError('notFound', 'Identity not found.');
      return;
    }
    await (await live()).unlinkIdentity(identityId, reason);
  },

  // ---------------------------------------------------------------- leads & CRM
  async createOrGetLead(profileId: string, suggestedTrack?: string): Promise<{ created: boolean }> {
    if (!isLive) {
      return { created: leadService.createOrGetLeadFromProfile(profileId, suggestedTrack).created };
    }
    const res = await (await live()).createOrGetLead(profileId, suggestedTrack);
    return { created: res.created };
  },

  async updateLeadStatus(leadId: string, status: LeadStatus): Promise<void> {
    if (!isLive) {
      if (!leadService.updateStatus(leadId, status)) throw new AppError('notFound', 'Lead not found.');
      return;
    }
    await (await live()).updateLeadStatus(leadId, status);
  },

  /** Demo: `assignee` is a team member's name. Live: a member's user id ('' = unassigned). */
  async assignLead(leadId: string, assignee: string): Promise<void> {
    if (!isLive) {
      if (!leadService.assignLead(leadId, assignee)) throw new AppError('notFound', 'Lead not found.');
      return;
    }
    await (await live()).assignLead(leadId, assignee || null);
  },

  async addLeadNote(leadId: string, content: string): Promise<void> {
    if (!isLive) {
      if (!leadService.addNote(leadId, content)) throw new AppError('notFound', 'Lead not found.');
      return;
    }
    await (await live()).addLeadNote(leadId, content);
  },

  async approveLeadForCrm(
    leadId: string,
  ): Promise<{ status: CRMSyncStatus; message: string; existingContact?: CRMContactRecord }> {
    if (!isLive) return crmSyncService.approveForCrmTransfer(leadId);
    const res = await (await live()).approveLeadForCrm(leadId);
    return { status: res.status as CRMSyncStatus, message: res.message };
  },

  async linkLeadToCrmContact(leadId: string, crmId: string): Promise<void> {
    if (!isLive) {
      if (!crmSyncService.linkToExistingCrmContact(leadId, crmId)) throw new AppError('notFound', 'Lead not found.');
      return;
    }
    await (await live()).linkLeadToCrmContact(leadId, crmId);
  },

  // ---------------------------------------------------------------- research queue
  async retryResearchJob(jobId: string): Promise<void> {
    if (!isLive) {
      if (!researchJobService.retryFailedJob(jobId)) throw new AppError('notFound', 'Research job not found.');
      return;
    }
    await (await live()).retryResearchJob(jobId);
  },

  /** Demo only: advances the simulated pipeline. Live jobs are run by the backend worker. */
  async runDemoResearchJob(jobId: string): Promise<void> {
    if (isLive) demoOnly('Running research jobs from the browser');
    if (!researchJobService.runDemoJob(jobId)) throw new AppError('notFound', 'Research job not found.');
  },

  // ---------------------------------------------------------------- exports
  /** Live mode: records the export in the audit log first; the file is only produced if that succeeds. */
  async logExport(
    entity: 'comments' | 'person_profiles' | 'companies' | 'qualified_leads' | 'analytics',
    rowCount: number,
    filters: Record<string, unknown> = {},
  ): Promise<void> {
    if (!isLive) return;
    await (await live()).logExport(entity, rowCount, filters);
  },

  // ---------------------------------------------------------------- workspace
  async updateSettings(current: WorkspaceSettings, next: WorkspaceSettings): Promise<void> {
    if (!isLive) {
      workspaceService.updateSettings(next);
      return;
    }
    await (await live()).updateSettings(current, next);
  },

  async markNotificationRead(id: string): Promise<void> {
    if (!isLive) {
      workspaceService.markNotificationRead(id);
      return;
    }
    await (await live()).markNotificationsRead([id]);
  },

  async markAllNotificationsRead(): Promise<void> {
    if (!isLive) {
      workspaceService.markAllNotificationsRead();
      return;
    }
    await (await live()).markNotificationsRead(null);
  },

  /** Demo only: restores the demonstration dataset. Never touches live data. */
  resetDemoData(): void {
    if (isLive) demoOnly('Resetting the dataset');
    workspaceService.resetDemoData();
  },
};

/**
 * Runs an action with a pending flag and an error toast.
 * Returns the action's result, or `undefined` if it failed.
 */
export function useActionRunner() {
  const { notify } = useToast();
  const [pending, setPending] = useState(false);

  const run = useCallback(
    async <T,>(failureTitle: string, fn: () => Promise<T> | T): Promise<T | undefined> => {
      setPending(true);
      try {
        return await fn();
      } catch (error) {
        const err = toAppError(error);
        notify(failureTitle, err.message, 'warning');
        if (err.kind === 'auth') window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [notify],
  );

  return { run, pending };
}
