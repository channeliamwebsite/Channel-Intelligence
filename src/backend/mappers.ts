/**
 * Database rows (views from migration 0011 and tables from 0005–0009) → the
 * frontend domain types the pages already use. Pure functions: no I/O.
 *
 * Rules:
 *   - Nothing is invented. Missing values become the same "Unknown"/empty values
 *     the demo uses for unevidenced data.
 *   - Lead scores come from the profile (v_qualified_leads joins them).
 *   - Records are marked isDemoData = false.
 */
import type {
  AIAnalysisRecord,
  Comment,
  Company,
  CompanyResearchHistoryEntry,
  ContentSource,
  EvidenceOrigin,
  IntegrationItem,
  LeadershipEvidence,
  NotificationItem,
  PersonProfile,
  ProfessionalEvidence,
  ProfileIntelligenceSummary,
  QualifiedLead,
  ResearchJob,
  ResearchNoteEntry,
  SocialIdentity,
  VerificationLogEntry,
} from '../types';
import type { WorkspaceSettings } from '../services/demoRepository';

// ---------------------------------------------------------------- row shapes
export interface ContentSourceRow {
  id: string; platform: ContentSource['platform']; source_type: ContentSource['sourceType'];
  title: string; url: string; external_content_id: string; account_name: string;
  collection_status: ContentSource['collectionStatus']; published_at: string | null;
  last_collected_at: string | null; created_at: string; comments_collected: number;
  thumbnail_url: string | null; view_count: number | null; like_count: number | null; comment_count: number | null;
  metadata_synced_at: string | null; ingestion_status: NonNullable<ContentSource['imported']>['ingestionStatus']; ingestion_error: string | null;
}
export interface IdentityRow {
  id: string; platform: SocialIdentity['platform']; platform_user_id: string; username: string;
  display_name: string; public_profile_url: string | null; avatar_url: string | null;
  bio_snippet: string | null; person_profile_id: string | null; candidate_profile_id: string | null;
  match_status: SocialIdentity['matchStatus']; match_note: string | null; created_at: string;
  interaction_count: number; first_seen_at: string | null; last_seen_at: string | null;
}
export interface CommentRow {
  id: string; content_source_id: string; social_identity_id: string; parent_comment_id: string | null;
  interaction_type: Comment['interactionType']; comment_text: string; like_count: number;
  published_at: string; processing_status: Comment['processingStatus'];
  category: Comment['category'] | null; sentiment: Comment['sentiment'] | null;
  business_intent: Comment['businessIntent'] | null; editorial_relevance: number | null;
  partnership_interest: boolean; sponsorship_interest: boolean; event_interest: boolean;
  advisory_interest: boolean; industry: Comment['industryClassification'] | null;
  relevance_score: number | null; industry_keywords: string[] | null;
  suggested_opportunity: string | null; is_business_relevant: boolean; platform: Comment['platform'];
  commenter_id: string | null; commenter_username: string; commenter_display_name: string;
  commenter_avatar_url: string | null; match_status: SocialIdentity['matchStatus']; removed_from_source_at: string | null;
}
export interface ProfileRow {
  id: string; full_name: string; primary_handle: string | null; avatar_url: string | null;
  designation: string; professional_category: PersonProfile['professionalCategory'];
  recommended_classification: PersonProfile['recommendedClassification'];
  company_id: string | null; company_name: string; industry: PersonProfile['industry'];
  location: string; website: string | null; professional_score: number; opportunity_score: number;
  evidence_confidence: number; verification_status: PersonProfile['verificationStatus'];
  verified_by_name: string | null; verified_at: string | null; is_business_relevant: boolean;
  recommended_priority: PersonProfile['leadPriority']; intelligence_summary: Partial<ProfileIntelligenceSummary> | null;
  created_at: string; platforms: PersonProfile['platforms'] | null;
  social_links: { platform: string; url: string }[] | null; total_comments: number;
  first_interaction: string | null; latest_interaction: string | null;
}
export interface EvidenceRow {
  id: string; person_profile_id: string; attribute_name: string; extracted_value: string;
  evidence_url: string; source_type: ProfessionalEvidence['sourceType']; extracted_description: string;
  confidence: number; verification_status: ProfessionalEvidence['verificationStatus'];
  origin: EvidenceOrigin; researched_at: string;
}
export interface ResearchNoteRow {
  id: string; person_profile_id: string | null; company_id: string | null; note: string;
  source_url: string | null; created_by: string | null; created_at: string;
}
export interface CompanyRow {
  id: string; name: string; website: string | null; industry: Company['industry']; location: string;
  description: string; employee_range: string | null; business_relevance: Company['businessRelevance'];
}
export interface LeadershipRow {
  id: string; company_id: string; person_profile_id: string | null; executive_name: string;
  claimed_role: string; source_type: string; source_url: string; confidence: number;
  verification_status: LeadershipEvidence['verificationStatus']; observed_at: string;
}
export interface LeadRow {
  id: string; person_profile_id: string; priority: QualifiedLead['priority']; status: QualifiedLead['status'];
  crm_sync_status: QualifiedLead['crmSyncStatus']; crm_external_id: string | null;
  crm_approved_by_name: string | null; crm_approved_at: string | null; crm_duplicate_reason: string | null;
  assigned_to: string | null; assigned_to_name: string | null; suggested_track: string;
  created_at: string; updated_at: string; professional_score: number; opportunity_score: number;
  evidence_confidence: number;
}
export interface LeadNoteRow { id: string; lead_id: string; author_id: string | null; content: string; created_at: string }
export interface ResearchJobRow {
  id: string; person_profile_id: string; social_identity_id: string | null; trigger_comment_id: string | null;
  status: ResearchJob['status']; current_stage: ResearchJob['currentStage']; business_relevance_passed: boolean;
  attempts: number; last_error: string | null; sources_checked: string[] | null;
  created_at: string; updated_at: string; evidence_extracted_count: number;
}
export interface ResearchEventRow {
  id: number; research_job_id: string; stage: ResearchJob['currentStage']; status: ResearchJob['status'];
  message: string; evidence_added: number | null; created_at: string;
}
export interface VerificationEventRow {
  id: string; person_profile_id: string; action: VerificationLogEntry['action'];
  previous_status: VerificationLogEntry['previousStatus']; new_status: VerificationLogEntry['newStatus'];
  reviewer_id: string | null; note: string; created_at: string;
}
export interface AnalysisRow {
  id: string; target_type: 'comment' | 'person_profile' | 'company'; comment_id: string | null;
  person_profile_id: string | null; provider: string; model: string; summary: string | null;
  confidence: number | null; extracted_signals: string[] | null; created_at: string;
}
export interface NotificationRow {
  id: string; category: NotificationItem['category']; title: string; description: string;
  link_path: string; read_at: string | null; created_at: string;
}
export interface IntegrationRow {
  provider: 'youtube' | 'instagram' | 'facebook' | 'meta_ads' | 'gemini' | 'crm';
  status: IntegrationItem['status']; status_detail: string | null; last_synced_at: string | null;
}
export interface WorkspaceRow {
  id: string; name: string; region_focus: string; min_business_relevance_for_research: number;
  high_priority_opportunity_threshold: number; block_auto_merge_by_name: boolean;
  block_duplicate_crm_transfer: boolean; require_human_verification_before_crm: boolean;
  email_digest_enabled: boolean; verification_alerts_enabled: boolean; is_demo: boolean;
}

export type NameMap = ReadonlyMap<string, string>;
const nameOf = (names: NameMap, id: string | null | undefined, fallback: string) =>
  (id && names.get(id)) || fallback;

// ---------------------------------------------------------------- mappers
export const mapContentSource = (r: ContentSourceRow): ContentSource => ({
  id: r.id,
  platform: r.platform,
  title: r.title,
  url: r.url,
  sourceType: r.source_type,
  externalContentId: r.external_content_id,
  accountName: r.account_name,
  collectionStatus: r.collection_status,
  commentsCollected: r.comments_collected ?? 0,
  lastCollectedAt: r.last_collected_at ?? r.created_at,
  publishedAt: r.published_at ?? r.created_at,
  imported: r.metadata_synced_at
    ? {
        thumbnailUrl: r.thumbnail_url,
        viewCount: r.view_count,
        likeCount: r.like_count,
        commentCount: r.comment_count,
        ingestionStatus: r.ingestion_status,
        ingestionError: r.ingestion_error,
      }
    : undefined,
});

export const mapIdentity = (r: IdentityRow): SocialIdentity => ({
  id: r.id,
  platform: r.platform,
  platformUserId: r.platform_user_id,
  username: r.username,
  displayName: r.display_name,
  publicProfileUrl: r.public_profile_url ?? '',
  avatar: r.avatar_url ?? undefined,
  bioSnippet: r.bio_snippet ?? undefined,
  personProfileId: r.person_profile_id,
  candidateProfileId: r.candidate_profile_id,
  matchStatus: r.match_status,
  matchNote: r.match_note ?? undefined,
  firstSeenAt: r.first_seen_at ?? r.created_at,
  lastSeenAt: r.last_seen_at ?? r.created_at,
  interactionCount: r.interaction_count ?? 0,
});

/**
 * Comments still waiting for classification keep null category/sentiment/intent/score,
 * so pages can say "Awaiting AI" instead of showing a made-up "None" or 0.
 * `relatedIds`: the comment's parent and replies.
 */
export function mapComment(r: CommentRow, relatedIds: string[]): Comment {
  return {
    id: r.id,
    interactionType: r.interaction_type,
    parentCommentId: r.parent_comment_id,
    platform: r.platform,
    commentText: r.comment_text,
    socialIdentityId: r.social_identity_id,
    commenterId: r.commenter_id,
    contentSourceId: r.content_source_id,
    category: r.category,
    sentiment: r.sentiment,
    businessIntent: r.business_intent,
    signals: {
      businessIntent: r.business_intent,
      editorialRelevance: r.editorial_relevance,
      partnershipInterest: r.partnership_interest,
      sponsorshipInterest: r.sponsorship_interest,
      eventInterest: r.event_interest,
      advisoryInterest: r.advisory_interest,
    },
    industryClassification: r.industry ?? 'Unknown',
    relevanceScore: r.relevance_score,
    industryKeywords: r.industry_keywords ?? [],
    suggestedOpportunity: r.suggested_opportunity ?? '',
    likes: r.like_count ?? 0,
    processingStatus: r.processing_status,
    isBusinessRelevant: r.is_business_relevant,
    relatedCommentIds: relatedIds,
    removedFromSourceAt: r.removed_from_source_at,
    createdAt: r.published_at,
  };
}

/** Commenter details carried by the comment itself, for authors outside the loaded identities. */
export const identityFromComment = (r: CommentRow): SocialIdentity => ({
  id: r.social_identity_id,
  platform: r.platform,
  platformUserId: '',
  username: r.commenter_username,
  displayName: r.commenter_display_name,
  publicProfileUrl: '',
  avatar: r.commenter_avatar_url ?? undefined,
  personProfileId: r.commenter_id,
  candidateProfileId: null,
  matchStatus: r.match_status,
  firstSeenAt: r.published_at,
  lastSeenAt: r.published_at,
  interactionCount: 1,
});

/** Shown until AI research has produced a summary for the profile. */
export const EMPTY_SUMMARY: ProfileIntelligenceSummary = {
  professionalRelevance: 'Not researched yet.',
  businessRelevance: 'Not researched yet.',
  potentialOpportunities: [],
  recommendedFollowUp: '',
  evidenceQuality: 'Insufficient',
  aiConfidenceNote: 'No AI research has run for this profile yet. Nothing here is inferred.',
};

export function mapResearchNote(r: ResearchNoteRow, names: NameMap): ResearchNoteEntry {
  return {
    id: r.id,
    url: r.source_url ?? undefined,
    note: r.note,
    addedBy: nameOf(names, r.created_by, 'Former member'),
    createdAt: r.created_at,
  };
}

export function mapProfile(r: ProfileRow, notes: ResearchNoteEntry[]): PersonProfile {
  const s = r.intelligence_summary ?? {};
  const hasSummary = Object.keys(s).length > 0;
  return {
    id: r.id,
    fullName: r.full_name,
    username: r.primary_handle ?? '',
    avatar: r.avatar_url ?? undefined,
    designation: r.designation,
    professionalCategory: r.professional_category,
    companyId: r.company_id,
    companyName: r.company_name || 'Unknown',
    industry: r.industry,
    location: r.location,
    website: r.website ?? undefined,
    socialLinks: r.social_links ?? [],
    professionalScore: r.professional_score,
    opportunityScore: r.opportunity_score,
    evidenceConfidence: r.evidence_confidence,
    verificationStatus: r.verification_status,
    verifiedBy: r.verified_by_name ?? undefined,
    verifiedAt: r.verified_at ?? undefined,
    platforms: r.platforms ?? [],
    totalComments: r.total_comments ?? 0,
    firstInteraction: r.first_interaction ?? r.created_at,
    latestInteraction: r.latest_interaction ?? r.created_at,
    isBusinessRelevant: r.is_business_relevant,
    leadPriority: r.recommended_priority,
    recommendedClassification: r.recommended_classification,
    intelligenceSummary: hasSummary
      ? { ...EMPTY_SUMMARY, ...s, potentialOpportunities: s.potentialOpportunities ?? [] }
      : EMPTY_SUMMARY,
    researchNotes: notes,
    isDemoData: false,
  };
}

export const mapEvidence = (r: EvidenceRow): ProfessionalEvidence => ({
  id: r.id,
  profileId: r.person_profile_id,
  attributeName: r.attribute_name,
  extractedValue: r.extracted_value,
  evidenceUrl: r.evidence_url,
  sourceType: r.source_type,
  extractedDescription: r.extracted_description,
  confidence: r.confidence,
  verificationStatus: r.verification_status,
  // Display value matches the demo: verified evidence shows as human-verified.
  origin: r.verification_status === 'human_verified' ? 'human_verified' : r.origin,
  recordedOrigin: r.origin,
  researchTimestamp: r.researched_at,
});

export const mapLeadership = (r: LeadershipRow): LeadershipEvidence => ({
  id: r.id,
  profileId: r.person_profile_id ?? undefined,
  executiveName: r.executive_name,
  claimedRole: r.claimed_role,
  sourceType: r.source_type,
  sourceUrl: r.source_url,
  confidence: r.confidence,
  verificationStatus: r.verification_status,
  observedAt: r.observed_at,
});

export function mapCompany(
  r: CompanyRow,
  leadership: LeadershipEvidence[],
  history: CompanyResearchHistoryEntry[],
): Company {
  return {
    id: r.id,
    name: r.name,
    website: r.website ?? '',
    industry: r.industry,
    location: r.location,
    description: r.description,
    employeeRange: r.employee_range ?? 'Unknown',
    businessRelevance: r.business_relevance,
    leadershipEvidence: leadership,
    researchHistory: history,
    isDemoData: false,
  };
}

export const mapCompanyNote = (r: ResearchNoteRow, names: NameMap): CompanyResearchHistoryEntry => ({
  id: r.id,
  summary: r.note,
  sourceUrl: r.source_url ?? undefined,
  recordedBy: nameOf(names, r.created_by, 'Former member'),
  recordedAt: r.created_at,
});

export function mapLead(r: LeadRow, notes: LeadNoteRow[], names: NameMap): QualifiedLead {
  return {
    id: r.id,
    profileId: r.person_profile_id,
    professionalScore: r.professional_score,
    opportunityScore: r.opportunity_score,
    evidenceConfidence: r.evidence_confidence,
    priority: r.priority,
    status: r.status,
    crmSyncStatus: r.crm_sync_status,
    crmExternalId: r.crm_external_id ?? undefined,
    crmApprovedBy: r.crm_approved_by_name ?? undefined,
    crmApprovedAt: r.crm_approved_at ?? undefined,
    crmDuplicateReason: r.crm_duplicate_reason ?? undefined,
    assignedTo: r.assigned_to_name ?? 'Unassigned',
    assignedToId: r.assigned_to,
    suggestedChanneliamTrack: r.suggested_track,
    notes: notes.map((n) => ({
      id: n.id,
      author: n.author_id ? nameOf(names, n.author_id, 'Former member') : 'System',
      content: n.content,
      createdAt: n.created_at,
    })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function mapResearchJob(r: ResearchJobRow, events: ResearchEventRow[]): ResearchJob {
  return {
    id: r.id,
    profileId: r.person_profile_id,
    socialIdentityId: r.social_identity_id,
    triggerCommentId: r.trigger_comment_id,
    status: r.status,
    currentStage: r.current_stage,
    businessRelevancePassed: r.business_relevance_passed,
    attempts: r.attempts,
    lastError: r.last_error ?? undefined,
    sourcesChecked: r.sources_checked ?? [],
    evidenceExtractedCount: r.evidence_extracted_count ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    history: events.map((e) => ({
      id: String(e.id),
      timestamp: e.created_at,
      stage: e.stage,
      status: e.status,
      message: e.message,
      evidenceAdded: e.evidence_added ?? undefined,
    })),
  };
}

export const mapVerificationEvent = (
  r: VerificationEventRow,
  profileNames: NameMap,
  names: NameMap,
): VerificationLogEntry => ({
  id: r.id,
  profileId: r.person_profile_id,
  profileName: nameOf(profileNames, r.person_profile_id, 'Unknown profile'),
  action: r.action,
  previousStatus: r.previous_status,
  newStatus: r.new_status,
  reviewer: nameOf(names, r.reviewer_id, 'Former member'),
  note: r.note,
  timestamp: r.created_at,
});

/** Company analyses have no place in the current UI; they are skipped. */
export function mapAnalysis(r: AnalysisRow): AIAnalysisRecord | null {
  const targetId = r.target_type === 'comment' ? r.comment_id : r.target_type === 'person_profile' ? r.person_profile_id : null;
  if (!targetId) return null;
  return {
    id: r.id,
    targetType: r.target_type === 'comment' ? 'comment' : 'profile',
    targetId,
    modelLabel: `${r.provider} · ${r.model}`,
    summary: r.summary ?? '',
    confidence: r.confidence ?? 0,
    extractedSignals: r.extracted_signals ?? [],
    analyzedAt: r.created_at,
  };
}

export const mapNotification = (r: NotificationRow): NotificationItem => ({
  id: r.id,
  title: r.title,
  description: r.description,
  category: r.category,
  targetRoute: r.link_path,
  createdAt: r.created_at,
  read: r.read_at !== null,
});

/**
 * The integrations page shows a fixed catalog (names, descriptions, permissions).
 * Live status comes from the `integrations` table; the Supabase entry is the live
 * backend itself, so it is Connected whenever this mode is running.
 */
const CATALOG_PROVIDER: Record<string, IntegrationRow['provider'] | 'backend' | undefined> = {
  'int-youtube': 'youtube',
  'int-instagram': 'instagram',
  'int-facebook': 'facebook',
  'int-gemini': 'gemini',
  'int-supabase': 'backend',
};

/** Catalog notes written for the demo build, reworded for live workspaces. */
const LIVE_PHASE_NOTE: Record<string, string | undefined> = {
  'int-supabase': 'Access is limited to workspace members by Row-Level Security.',
};

export function mapIntegrations(catalog: IntegrationItem[], rows: IntegrationRow[]): IntegrationItem[] {
  const byProvider = new Map(rows.map((r) => [r.provider, r]));
  return catalog.map((entry) => {
    const item = { ...entry, phaseNote: LIVE_PHASE_NOTE[entry.id] ?? entry.phaseNote };
    const provider = CATALOG_PROVIDER[item.id];
    if (provider === 'backend') {
      return { ...item, status: 'Connected', configurationStatus: 'Live workspace data (Supabase)', lastSyncedAt: null };
    }
    const row = provider ? byProvider.get(provider) : undefined;
    if (!row) return { ...item, status: 'Not Configured', configurationStatus: 'Not configured', lastSyncedAt: null };
    return {
      ...item,
      status: row.status,
      configurationStatus: row.status_detail ?? row.status,
      lastSyncedAt: row.last_synced_at,
    };
  });
}

export const mapSettings = (r: WorkspaceRow): WorkspaceSettings => ({
  workspaceName: r.name,
  regionFocus: r.region_focus,
  minBusinessRelevanceForResearch: r.min_business_relevance_for_research,
  highPriorityOpportunityThreshold: r.high_priority_opportunity_threshold,
  blockAutoMergeByName: r.block_auto_merge_by_name,
  blockDuplicateCrmTransfer: r.block_duplicate_crm_transfer,
  requireHumanVerificationBeforeCrm: r.require_human_verification_before_crm,
  emailDigestEnabled: r.email_digest_enabled,
  verificationAlertsEnabled: r.verification_alerts_enabled,
});

/** Groups rows by a key, keeping their order. */
export function groupBy<T>(rows: T[], key: (row: T) => string | null | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}
