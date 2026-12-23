import type { WorkspaceMemberRow } from '../auth/backend';
import { DEMO_INTEGRATIONS } from '../data/demoLeads';
import type { DemoStoreState } from '../services/demoRepository';
import type { Domain } from './api';
import {
  groupBy, mapAnalysis, mapComment, mapCompany, mapCompanyNote, mapContentSource, mapEvidence,
  identityFromComment, mapIdentity, mapIntegrations, mapLead, mapLeadership, mapNotification, mapProfile, mapResearchJob,
  mapResearchNote, mapSettings, mapVerificationEvent,
  type AnalysisRow, type CommentRow, type CompanyRow, type ContentSourceRow, type EvidenceRow,
  type IdentityRow, type IntegrationRow, type LeadNoteRow, type LeadRow, type LeadershipRow,
  type NotificationRow, type ProfileRow, type ResearchEventRow, type ResearchJobRow,
  type ResearchNoteRow, type VerificationEventRow, type WorkspaceRow,
} from './mappers';

type Loaded = Record<Domain, unknown>;

const byDateDesc = <T,>(get: (x: T) => string) => (a: T, b: T) =>
  new Date(get(b)).getTime() - new Date(get(a)).getTime();

/**
 * Builds the store shape the existing services read, from one consistent set of
 * query results. Only live rows are used: no demo record is ever mixed in (the
 * integrations catalog contributes descriptive text only, not data).
 */
export function assembleState(d: Loaded): DemoStoreState {
  const members = d.members as WorkspaceMemberRow[];
  const names = new Map(members.map((m) => [m.user_id, m.full_name || 'Team member']));

  const researchNotes = d.researchNotes as ResearchNoteRow[];
  const profileNotes = groupBy(researchNotes, (n) => n.person_profile_id);
  const companyNotes = groupBy(researchNotes, (n) => n.company_id);

  const profiles = (d.profiles as ProfileRow[]).map((r) =>
    mapProfile(
      r,
      (profileNotes.get(r.id) ?? [])
        .map((n) => mapResearchNote(n, names))
        .sort(byDateDesc((n) => n.createdAt)),
    ),
  );
  const profileNames = new Map(profiles.map((p) => [p.id, p.fullName]));

  const leadership = groupBy(d.leadership as LeadershipRow[], (l) => l.company_id);
  const companies = (d.companies as CompanyRow[]).map((r) =>
    mapCompany(
      r,
      (leadership.get(r.id) ?? []).map(mapLeadership),
      (companyNotes.get(r.id) ?? []).map((n) => mapCompanyNote(n, names)).sort(byDateDesc((n) => n.recordedAt)),
    ),
  );

  const notesByLead = groupBy(d.leadNotes as LeadNoteRow[], (n) => n.lead_id);
  const leads = (d.leads as LeadRow[])
    .map((r) =>
      mapLead(r, (notesByLead.get(r.id) ?? []).sort(byDateDesc((n) => n.created_at)), names),
    )
    .sort(byDateDesc((l) => l.createdAt));

  const eventsByJob = groupBy(d.jobEvents as ResearchEventRow[], (e) => e.research_job_id);
  const researchJobs = (d.jobs as ResearchJobRow[]).map((r) =>
    mapResearchJob(r, (eventsByJob.get(r.id) ?? []).sort(byDateDesc((e) => e.created_at))),
  );

  const commentRows = d.comments as CommentRow[];
  const replies = groupBy(commentRows, (c) => c.parent_comment_id);
  const comments = commentRows
    .map((r) => mapComment(r, [...(r.parent_comment_id ? [r.parent_comment_id] : []), ...(replies.get(r.id) ?? []).map((c) => c.id)]))
    .sort(byDateDesc((c) => c.createdAt));

  const identities = new Map((d.identities as IdentityRow[]).map((r) => [r.id, mapIdentity(r)]));
  for (const r of commentRows) {
    if (!identities.has(r.social_identity_id)) identities.set(r.social_identity_id, identityFromComment(r));
  }

  return {
    profiles,
    socialIdentities: [...identities.values()],
    evidence: (d.evidence as EvidenceRow[]).map(mapEvidence).sort(byDateDesc((e) => e.researchTimestamp)),
    companies,
    comments,
    contentSources: (d.sources as ContentSourceRow[]).map(mapContentSource).sort(byDateDesc((s) => s.publishedAt)),
    leads,
    // There is no CRM connection yet: duplicate checks run in the database
    // (approve_lead_for_crm) against this workspace's approved leads.
    crmContacts: [],
    researchJobs,
    verificationHistory: (d.verification as VerificationEventRow[])
      .map((r) => mapVerificationEvent(r, profileNames, names))
      .sort(byDateDesc((v) => v.timestamp)),
    aiAnalyses: (d.analyses as AnalysisRow[])
      .map(mapAnalysis)
      .filter((a): a is NonNullable<typeof a> => a !== null)
      .sort(byDateDesc((a) => a.analyzedAt)),
    notifications: (d.notifications as NotificationRow[])
      .map(mapNotification)
      .sort(byDateDesc((n) => n.createdAt)),
    integrations: mapIntegrations(DEMO_INTEGRATIONS, d.integrations as IntegrationRow[]),
    settings: mapSettings(d.settings as WorkspaceRow),
  };
}
