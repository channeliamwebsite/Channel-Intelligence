/**
 * Live (Supabase) data access. Loaded only when VITE_DATA_SOURCE=supabase.
 *
 * Reads use the security_invoker views from migration 0011 and the base tables,
 * always filtered by the active workspace (RLS enforces the same boundary in the
 * database). Writes use the workflow functions from migration 0012, or a direct
 * update only on columns the database grants to clients (column grants + RLS).
 * Protected workflow fields (verification, CRM approval, identity links, scores)
 * are never written directly.
 */
import { getSupabase } from '../lib/supabase';
import { queryClient } from './queryClient';
import { AppError, toAppError } from './errors';
import { assembleState } from './assemble';
import { demoRepository } from '../services/demoRepository';
import type {
  AnalysisRow, CommentRow, CompanyRow, ContentSourceRow, EvidenceRow, IdentityRow, IntegrationRow,
  LeadNoteRow, LeadRow, LeadershipRow, NotificationRow, ProfileRow, ResearchEventRow, ResearchJobRow,
  ResearchNoteRow, VerificationEventRow, WorkspaceRow,
} from './mappers';
import type {
  ContentSource, LeadPriority, LeadStatus, PersonProfile, VerificationStatus,
} from '../types';
import type { WorkspaceSettings } from '../services/demoRepository';
import type { WorkspaceMemberRow } from '../auth/backend';
import type { WorkspaceRole } from '../auth/permissions';

// ------------------------------------------------------------------ workspace scope
let activeWorkspaceId: string | null = null;

/** Set by LiveDataProvider for the signed-in user's active workspace. */
export function setActiveWorkspace(id: string | null): void {
  activeWorkspaceId = id;
}

export function ws(): string {
  if (!activeWorkspaceId) throw new AppError('auth', 'No active workspace. Please sign in again.');
  return activeWorkspaceId;
}

const db = () => getSupabase();

export function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw toAppError(res.error);
  return res.data;
}

// ------------------------------------------------------------------ query keys
export const DOMAINS = [
  'settings', 'members', 'sources', 'identities', 'comments', 'profiles', 'evidence',
  'researchNotes', 'companies', 'leadership', 'leads', 'leadNotes', 'jobs', 'jobEvents',
  'verification', 'analyses', 'notifications', 'integrations',
] as const;
export type Domain = (typeof DOMAINS)[number];

export const keys = {
  all: (workspaceId: string) => ['ws', workspaceId] as const,
  domain: (workspaceId: string, d: Domain) => ['ws', workspaceId, d] as const,
  invitations: (workspaceId: string) => ['ws', workspaceId, 'invitations'] as const,
};

// ------------------------------------------------------------------ reads
const PAGE = 1000;
const MAX_ROWS = 20_000;

/** Reads every row of a workspace-scoped table or view, 1,000 at a time. */
async function fetchAll<T>(relation: string, columns = '*', filter?: (q: any) => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    let q = db().from(relation).select(columns).eq('workspace_id', ws());
    if (filter) q = filter(q);
    const rows = check(await q.order('id', { ascending: true }).range(from, from + PAGE - 1)) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
  // Fail loudly rather than show a silently truncated workspace.
  throw new AppError('limit', `More than ${MAX_ROWS.toLocaleString()} rows in ${relation}; paged loading is needed.`);
}

/**
 * Imported data can outgrow what a browser should hold. Comments, commenters and AI
 * results are loaded newest first up to this many; LiveDataProvider tells the user when
 * the limit is reached, and a selected video's comments are loaded on demand.
 */
export const RECENT_ROWS = 5000;

async function fetchNewest<T>(relation: string, columns: string, orderBy: string, max = RECENT_ROWS, filter?: (q: any) => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += PAGE) {
    let q = db().from(relation).select(columns).eq('workspace_id', ws());
    if (filter) q = filter(q);
    const rows = check(await q.order(orderBy, { ascending: false }).order('id', { ascending: true }).range(from, from + PAGE - 1)) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const COMMENT_COLUMNS =
  'id,content_source_id,social_identity_id,parent_comment_id,interaction_type,comment_text,like_count,published_at,processing_status,category,sentiment,business_intent,editorial_relevance,partnership_interest,sponsorship_interest,event_interest,advisory_interest,industry,relevance_score,industry_keywords,suggested_opportunity,is_business_relevant,platform,commenter_id,commenter_username,commenter_display_name,commenter_avatar_url,match_status,removed_from_source_at';

const byId = <T extends { id: string }>(...lists: T[][]): T[] => [...new Map(lists.flat().map((r) => [r.id, r])).values()];

/** Adds one video's newest comments to the loaded ones (for videos older than the newest 5,000 comments). */
export async function loadSourceComments(sourceId: string): Promise<void> {
  const id = ws();
  const rows = await fetchNewest<CommentRow>('v_comments', COMMENT_COLUMNS, 'published_at', RECENT_ROWS, (q) => q.eq('content_source_id', sourceId));
  if (activeWorkspaceId !== id) return; // workspace switched meanwhile
  queryClient.setQueryData<CommentRow[]>(keys.domain(id, 'comments'), (old) => (old ? byId(old, rows) : old));
  syncStoreFromCache(id);
}

export const fetchers: Record<Domain, () => Promise<unknown>> = {
  settings: async () =>
    check(await db().from('workspaces').select(
      'id,name,region_focus,min_business_relevance_for_research,high_priority_opportunity_threshold,block_auto_merge_by_name,block_duplicate_crm_transfer,require_human_verification_before_crm,email_digest_enabled,verification_alerts_enabled,is_demo',
    ).eq('id', ws()).single()) as WorkspaceRow,
  members: async () =>
    check(await db().rpc('list_workspace_members', { p_workspace: ws() })) as WorkspaceMemberRow[],
  sources: () => fetchAll<ContentSourceRow>('v_content_sources',
    'id,platform,source_type,title,url,external_content_id,account_name,collection_status,published_at,last_collected_at,created_at,comments_collected,thumbnail_url,view_count,like_count,comment_count,metadata_synced_at,ingestion_status,ingestion_error'),
  // Every identity that is linked or has a suggested match, plus the newest others.
  identities: async () => byId(...await Promise.all([
    fetchAll<IdentityRow>('v_social_identities', '*', (q) => q.or('person_profile_id.not.is.null,candidate_profile_id.not.is.null')),
    fetchNewest<IdentityRow>('v_social_identities', '*', 'created_at'),
  ])),
  // Never `related_comment_ids`: assemble.ts works out parent and replies from these rows.
  comments: () => fetchNewest<CommentRow>('v_comments', COMMENT_COLUMNS, 'published_at'),
  profiles: () => fetchAll<ProfileRow>('v_person_profiles'),
  evidence: () => fetchAll<EvidenceRow>('profile_evidence',
    'id,person_profile_id,attribute_name,extracted_value,evidence_url,source_type,extracted_description,confidence,verification_status,origin,researched_at'),
  researchNotes: () => fetchAll<ResearchNoteRow>('research_notes'),
  companies: () => fetchAll<CompanyRow>('v_companies',
    'id,name,website,industry,location,description,employee_range,business_relevance'),
  leadership: () => fetchAll<LeadershipRow>('company_leadership_evidence'),
  leads: () => fetchAll<LeadRow>('v_qualified_leads'),
  leadNotes: () => fetchAll<LeadNoteRow>('lead_notes', 'id,lead_id,author_id,content,created_at'),
  jobs: () => fetchAll<ResearchJobRow>('v_research_jobs'),
  jobEvents: () => fetchAll<ResearchEventRow>('research_job_events',
    'id,research_job_id,stage,status,message,evidence_added,created_at'),
  verification: () => fetchAll<VerificationEventRow>('verification_events'),
  analyses: () => fetchNewest<AnalysisRow>('ai_analyses',
    'id,target_type,comment_id,person_profile_id,provider,model,summary,confidence,extracted_signals,created_at', 'created_at',
    RECENT_ROWS, (q) => q.eq('status', 'succeeded')),
  // RLS returns only the signed-in user's own notifications.
  notifications: () => fetchAll<NotificationRow>('notifications',
    'id,category,title,description,link_path,read_at,created_at'),
  integrations: () => fetchAll<IntegrationRow>('integrations', 'id,provider,status,status_detail,last_synced_at'),
};

export interface InvitationRow { id: string; email: string; role: WorkspaceRole; expires_at: string; created_at: string }

/** Open invitations (owners/admins only; RLS returns nothing for other roles). */
export async function fetchOpenInvitations(): Promise<InvitationRow[]> {
  return check(await db().from('workspace_invitations')
    .select('id,email,role,expires_at,created_at')
    .eq('workspace_id', ws()).is('accepted_at', null).is('revoked_at', null)
    .order('created_at', { ascending: false })) as InvitationRow[];
}

// ------------------------------------------------------------------ invalidation
export async function refresh(...domains: Domain[]): Promise<void> {
  const id = ws();
  await Promise.all(domains.map((d) => queryClient.invalidateQueries({ queryKey: keys.domain(id, d) })));
  syncStoreFromCache(id);
}

/**
 * Rebuilds the page store from the query cache right away, so that when an action
 * resolves (and its success message shows) the pages already show the new data.
 * LiveDataProvider does the same on every cache change; this only removes the lag.
 */
function syncStoreFromCache(workspaceId: string): void {
  if (activeWorkspaceId !== workspaceId) return; // workspace switched meanwhile
  const data = {} as Record<Domain, unknown>;
  for (const d of DOMAINS) {
    const value = queryClient.getQueryData(keys.domain(workspaceId, d));
    if (value === undefined) return;
    data[d] = value;
  }
  demoRepository.replaceState(assembleState(data));
}

const PROFILE_VIEWS: Domain[] = ['profiles', 'evidence', 'leads', 'verification', 'notifications'];

// ------------------------------------------------------------------ writes
export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  return check(await db().rpc(fn, args)) as T;
}

/** Content sources: analysts, admins and owners (RLS + column grants). */
export async function addContentSource(p: {
  platform: ContentSource['platform']; sourceType: ContentSource['sourceType']; title: string;
  url: string; externalContentId: string; accountName: string;
}): Promise<string> {
  const row = check(await db().from('content_sources').insert({
    workspace_id: ws(), platform: p.platform, source_type: p.sourceType, title: p.title.trim(),
    url: p.url, external_content_id: p.externalContentId.trim(), account_name: p.accountName.trim(),
  }).select('id').single()) as { id: string };
  await refresh('sources');
  return row.id;
}

export async function updateContentSource(id: string, u: Partial<Pick<ContentSource,
  'platform' | 'sourceType' | 'title' | 'url' | 'externalContentId' | 'accountName' | 'collectionStatus'>>): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (u.platform !== undefined) patch.platform = u.platform;
  if (u.sourceType !== undefined) patch.source_type = u.sourceType;
  if (u.title !== undefined) patch.title = u.title.trim();
  if (u.url !== undefined) patch.url = u.url;
  if (u.externalContentId !== undefined) patch.external_content_id = u.externalContentId.trim();
  if (u.accountName !== undefined) patch.account_name = u.accountName.trim();
  if (u.collectionStatus !== undefined) patch.collection_status = u.collectionStatus;
  const rows = check(await db().from('content_sources').update(patch).eq('workspace_id', ws()).eq('id', id).select('id')) as unknown[];
  if (rows.length === 0) throw new AppError('permission', 'This source could not be updated. It may have been removed, or your role cannot edit sources.');
  await refresh('sources');
}

export async function setCommentRelevance(commentId: string, relevant: boolean): Promise<void> {
  await rpc('set_comment_relevance', { p_comment: commentId, p_relevant: relevant });
  await refresh('comments');
}

/**
 * Deletes everything stored about a commenter and blocks later syncs from importing them
 * again. A commenter linked to a person profile is erased together with that profile.
 */
export async function eraseCommenter(identityId: string, profileId: string | null): Promise<void> {
  if (profileId) await rpc('erase_person', { p_profile: profileId });
  else await rpc('erase_identity', { p_identity: identityId });
  await refresh(...DOMAINS.filter((d) => d !== 'settings' && d !== 'members'));
}

export async function addCompanyResearch(companyId: string, note: string, url?: string): Promise<void> {
  await rpc('add_research_note', { p_note: note, p_company: companyId, p_url: url ?? null });
  await refresh('researchNotes');
}

export async function addProfileResearchNote(profileId: string, note: string, url?: string): Promise<void> {
  await rpc('add_research_note', { p_note: note, p_profile: profileId, p_url: url ?? null });
  await refresh('researchNotes', 'evidence');
}

type ProfileEdit = Partial<Pick<PersonProfile,
  'fullName' | 'designation' | 'professionalCategory' | 'companyName' | 'industry' | 'location' |
  'website' | 'isBusinessRelevant' | 'leadPriority'>>;

/** Direct update of client-editable columns; the database logs an "Edited" event. */
export async function updateProfile(id: string, u: ProfileEdit): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (u.fullName !== undefined) patch.full_name = u.fullName.trim();
  if (u.designation !== undefined) patch.designation = u.designation.trim() || 'Unknown';
  if (u.professionalCategory !== undefined) patch.professional_category = u.professionalCategory;
  if (u.industry !== undefined) patch.industry = u.industry;
  if (u.location !== undefined) patch.location = u.location.trim() || 'Unknown';
  if (u.website !== undefined) patch.website = u.website || null;
  if (u.isBusinessRelevant !== undefined) patch.is_business_relevant = u.isBusinessRelevant;
  if (u.leadPriority !== undefined) patch.recommended_priority = u.leadPriority;
  if (u.companyName !== undefined) {
    const name = u.companyName.trim();
    if (!name || name.toLowerCase() === 'unknown') {
      patch.company_id = null;
      patch.company_name_unlinked = null;
    } else {
      // Link to a company of this workspace with the same name; otherwise keep the text.
      const companies = check(await db().from('companies').select('id,name').eq('workspace_id', ws())) as { id: string; name: string }[];
      const match = companies.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
      patch.company_id = match?.id ?? null;
      patch.company_name_unlinked = match ? null : name;
    }
  }
  if (Object.keys(patch).length === 0) return;
  const rows = check(await db().from('person_profiles').update(patch).eq('workspace_id', ws()).eq('id', id).select('id')) as unknown[];
  if (rows.length === 0) throw new AppError('permission', 'This profile could not be updated. Your role may not allow editing profiles.');
  await refresh('profiles', 'verification', 'leads', 'companies');
}

export async function reviewProfile(profileId: string, action: 'Approved' | 'Rejected' | 'Marked Uncertain' | 'Requested Research', note?: string): Promise<VerificationStatus> {
  const status = await rpc<VerificationStatus>('review_profile', { p_profile: profileId, p_action: action, p_note: note?.trim() || null });
  await refresh(...PROFILE_VIEWS, 'jobs', 'jobEvents');
  return status;
}

export async function verifyEvidence(evidenceId: string, status: VerificationStatus): Promise<void> {
  await rpc('verify_evidence', { p_evidence: evidenceId, p_status: status });
  await refresh('evidence');
}

export async function linkIdentity(identityId: string, profileId: string, mode: 'Confirmed' | 'Manually linked', note?: string): Promise<void> {
  await rpc('link_social_identity', { p_identity: identityId, p_profile: profileId, p_mode: mode, p_note: note?.trim() || null });
  await refresh('identities', 'comments', 'profiles', 'companies', 'notifications');
}

export async function unlinkIdentity(identityId: string, reason?: string): Promise<void> {
  await rpc('unlink_social_identity', { p_identity: identityId, p_reason: reason?.trim() || null });
  await refresh('identities', 'comments', 'profiles', 'companies');
}

export async function createOrGetLead(profileId: string, suggestedTrack?: string): Promise<{ leadId: string; created: boolean }> {
  const rows = await rpc<{ lead_id: string; created: boolean }[]>('create_or_get_lead', { p_profile: profileId, p_suggested_track: suggestedTrack ?? null });
  const row = rows[0];
  if (row?.created) await refresh('leads', 'leadNotes', 'notifications', 'companies');
  return { leadId: row.lead_id, created: row.created };
}

async function updateLead(leadId: string, patch: Record<string, unknown>): Promise<void> {
  const rows = check(await db().from('qualified_leads').update(patch).eq('workspace_id', ws()).eq('id', leadId).select('id')) as unknown[];
  if (rows.length === 0) throw new AppError('permission', 'This lead could not be updated. Your role may not allow managing leads.');
  await refresh('leads');
}

export const updateLeadStatus = (leadId: string, status: LeadStatus) => updateLead(leadId, { status });
export const updateLeadPriority = (leadId: string, priority: LeadPriority) => updateLead(leadId, { priority });
/** `assigneeId` must be a member of the workspace (checked by the database). */
export const assignLead = (leadId: string, assigneeId: string | null) => updateLead(leadId, { assigned_to: assigneeId });

export async function addLeadNote(leadId: string, content: string): Promise<void> {
  check(await db().from('lead_notes').insert({ workspace_id: ws(), lead_id: leadId, content: content.trim() }));
  await refresh('leadNotes');
}

export async function approveLeadForCrm(leadId: string): Promise<{ status: string; message: string }> {
  const rows = await rpc<{ crm_sync_status: string; message: string }[]>('approve_lead_for_crm', { p_lead: leadId });
  await refresh('leads', 'notifications');
  return { status: rows[0]?.crm_sync_status ?? 'Sync Failed', message: rows[0]?.message ?? '' };
}

export async function linkLeadToCrmContact(leadId: string, crmExternalId: string): Promise<void> {
  await rpc('link_lead_to_crm_contact', { p_lead: leadId, p_crm_external_id: crmExternalId });
  await refresh('leads');
}

export async function enqueueResearch(profileId: string): Promise<string> {
  const jobId = await rpc<string>('enqueue_profile_research', { p_profile: profileId, p_trigger_comment: null });
  await refresh('jobs', 'jobEvents');
  return jobId;
}

export async function retryResearchJob(jobId: string): Promise<void> {
  await rpc('retry_research_job', { p_job: jobId });
  await refresh('jobs', 'jobEvents');
}

/** Records a data export in the audit log (owner/admin can review it). */
export async function logExport(
  entity: 'comments' | 'person_profiles' | 'companies' | 'qualified_leads' | 'analytics',
  rowCount: number,
  filters: Record<string, unknown>,
): Promise<void> {
  await rpc('log_export', { p_workspace: ws(), p_entity: entity, p_row_count: rowCount, p_filters: filters });
}

/** Erasures to keep outside the database, for use after restoring a backup (owner/admin with 2FA). */
export async function fetchErasureList(): Promise<{ accounts: unknown[]; profiles: unknown[] }> {
  return rpc('get_erasure_list', { p_workspace: ws() });
}

export async function markNotificationsRead(ids: string[] | null): Promise<void> {
  await rpc('mark_notifications_read', { p_workspace: ws(), p_ids: ids });
  await refresh('notifications');
}

/** Sends only changed columns; the database decides which roles may change which. */
export async function updateSettings(current: WorkspaceSettings, next: WorkspaceSettings): Promise<void> {
  const map: [keyof WorkspaceSettings, string][] = [
    ['workspaceName', 'name'], ['regionFocus', 'region_focus'],
    ['minBusinessRelevanceForResearch', 'min_business_relevance_for_research'],
    ['highPriorityOpportunityThreshold', 'high_priority_opportunity_threshold'],
    ['blockAutoMergeByName', 'block_auto_merge_by_name'],
    ['blockDuplicateCrmTransfer', 'block_duplicate_crm_transfer'],
    ['requireHumanVerificationBeforeCrm', 'require_human_verification_before_crm'],
    ['emailDigestEnabled', 'email_digest_enabled'],
    ['verificationAlertsEnabled', 'verification_alerts_enabled'],
  ];
  const patch: Record<string, unknown> = {};
  for (const [k, col] of map) if (current[k] !== next[k]) patch[col] = next[k];
  if (Object.keys(patch).length === 0) return;
  const rows = check(await db().from('workspaces').update(patch).eq('id', ws()).select('id')) as unknown[];
  if (rows.length === 0) throw new AppError('permission', 'Only workspace owners and admins (with two-step verification) can change settings.');
  await refresh('settings');
}

// ------------------------------------------------------------------ team (0004 functions)
export async function setMemberRole(userId: string, role: WorkspaceRole): Promise<void> {
  await rpc('set_member_role', { p_workspace: ws(), p_user: userId, p_role: role });
  await refresh('members');
}

export async function removeMember(userId: string): Promise<void> {
  await rpc('remove_member', { p_workspace: ws(), p_user: userId });
  await refresh('members');
}

/**
 * Records an invitation. The invitation email itself is sent by a future Edge
 * Function (service role); until then the invitee signs up with this address and
 * accepts it on the Accept invitation page.
 */
export async function createInvitation(email: string, role: Exclude<WorkspaceRole, 'owner'>): Promise<void> {
  check(await db().from('workspace_invitations').insert({ workspace_id: ws(), email: email.trim().toLowerCase(), role }));
  await queryClient.invalidateQueries({ queryKey: keys.invitations(ws()) });
}

export async function revokeInvitation(id: string): Promise<void> {
  const rows = check(await db().from('workspace_invitations').update({ revoked_at: new Date().toISOString() })
    .eq('workspace_id', ws()).eq('id', id).select('id')) as unknown[];
  if (rows.length === 0) throw new AppError('permission', 'This invitation could not be revoked.');
  await queryClient.invalidateQueries({ queryKey: keys.invitations(ws()) });
}
