import { VerificationStatus } from './common';

export type LeadPriority = 'A' | 'B' | 'C' | 'D';

export type LeadStatus =
  | 'New'
  | 'Awaiting Verification'
  | 'Qualified'
  | 'Contacted'
  | 'Interested'
  | 'Converted'
  | 'Rejected';

export type CRMSyncStatus =
  | 'Not Synced'
  | 'Pending Approval'
  | 'Approved for CRM'
  | 'Synced'
  | 'Duplicate Detected'
  | 'Sync Failed';

export interface LeadNote {
  id: string;
  author: string;
  content: string;
  createdAt: string;
}

export interface QualifiedLead {
  id: string;
  profileId: string;
  // Three independent intelligence measures preserved explicitly
  professionalScore: number;
  opportunityScore: number;
  evidenceConfidence: number;
  priority: LeadPriority;
  status: LeadStatus;
  crmSyncStatus: CRMSyncStatus;
  crmExternalId?: string;
  crmApprovedBy?: string;
  crmApprovedAt?: string;
  crmDuplicateReason?: string;
  assignedTo: string;
  /** Live data only: user id of the assignee (assignedTo holds the display name). */
  assignedToId?: string | null;
  suggestedChanneliamTrack: string;
  notes: LeadNote[];
  createdAt: string;
  updatedAt: string;
}

export interface CRMContactRecord {
  crmId: string;
  fullName: string;
  companyName: string;
  profileId?: string;
  linkedHandles: string[];
  syncedAt: string;
}

export type ResearchJobStatus =
  | 'Research pending'
  | 'Research running'
  | 'Research completed'
  | 'Research failed'
  | 'Manual review required';

export type PipelineStage =
  | 'Comment collection'
  | 'Comment classification'
  | 'Unique identity detection'
  | 'Business relevance filtering'
  | 'Profile research'
  | 'Evidence extraction'
  | 'Verification queue';

export interface ResearchHistoryEntry {
  id: string;
  timestamp: string;
  stage: PipelineStage;
  status: ResearchJobStatus;
  message: string;
  evidenceAdded?: number;
}

export interface ResearchJob {
  id: string;
  profileId: string;
  socialIdentityId: string | null; // null when the profile has no linked social identity yet
  triggerCommentId: string | null; // null when no comment triggered the job (e.g. manual request)
  status: ResearchJobStatus;
  currentStage: PipelineStage;
  businessRelevancePassed: boolean;
  attempts: number;
  lastError?: string;
  sourcesChecked: string[];
  evidenceExtractedCount: number;
  createdAt: string;
  updatedAt: string;
  history: ResearchHistoryEntry[];
}

export interface VerificationLogEntry {
  id: string;
  profileId: string;
  profileName: string;
  action: 'Approved' | 'Rejected' | 'Edited' | 'Marked Uncertain' | 'Requested Research';
  previousStatus: VerificationStatus;
  newStatus: VerificationStatus;
  reviewer: string;
  note: string;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  category: 'verification' | 'lead' | 'research' | 'identity' | 'system';
  targetRoute: string;
  createdAt: string;
  read: boolean;
}
