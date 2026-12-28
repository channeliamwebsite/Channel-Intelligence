/**
 * Five-role permission model (docs/SECURITY_PLAN.md §3, decision D2).
 *
 * The UI uses this to explain and block actions early. The database enforces the
 * same rules independently (RLS, column grants, SECURITY DEFINER functions), so
 * this file is a convenience, not the security boundary.
 */
export type WorkspaceRole = 'owner' | 'admin' | 'analyst' | 'reviewer' | 'viewer';

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  analyst: 'Analyst',
  reviewer: 'Reviewer',
  viewer: 'Viewer',
};

export type Capability =
  | 'read'
  | 'export'
  | 'markCommentRelevance'
  | 'linkIdentity'
  | 'erasePerson'
  | 'editProfile'
  | 'addResearch'
  | 'runResearch'
  | 'verify'
  | 'manageLeads'
  | 'approveCrm'
  | 'manageSources'
  | 'runPilotImport'
  | 'connectMeta'
  | 'manageSettings'
  | 'manageMembers'
  | 'manageOwners'
  | 'readAuditLog'
  | 'resetDemo';

const ALL: WorkspaceRole[] = ['owner', 'admin', 'analyst', 'reviewer', 'viewer'];
const EDITORS: WorkspaceRole[] = ['owner', 'admin', 'analyst', 'reviewer'];

export const PERMISSIONS: Record<Capability, readonly WorkspaceRole[]> = {
  read: ALL,
  export: ALL,
  markCommentRelevance: EDITORS,
  linkIdentity: ['owner', 'admin', 'analyst'],
  erasePerson: ['owner', 'admin'],
  editProfile: EDITORS,
  addResearch: EDITORS,
  runResearch: EDITORS,
  // D2: analysts may verify, but never evidence they created (enforced by the
  // verification functions in the database).
  verify: EDITORS,
  manageLeads: EDITORS,
  approveCrm: ['owner', 'admin', 'reviewer'],
  manageSources: ['owner', 'admin', 'analyst'],
  runPilotImport: ['owner'],
  connectMeta: ['owner'],
  manageSettings: ['owner', 'admin'],
  manageMembers: ['owner', 'admin'],
  manageOwners: ['owner'],
  readAuditLog: ['owner', 'admin'],
  resetDemo: ['owner', 'admin'],
};

export const CAPABILITY_LABELS: Record<Capability, string> = {
  read: 'view workspace data',
  export: 'export data',
  markCommentRelevance: 'change comment relevance',
  linkIdentity: 'link or unlink social identities',
  erasePerson: 'erase a person',
  editProfile: 'edit profiles',
  addResearch: 'add research notes',
  runResearch: 'run or retry research',
  verify: 'verify profiles and evidence',
  manageLeads: 'manage leads',
  approveCrm: 'approve leads for CRM transfer',
  manageSources: 'manage content sources',
  runPilotImport: 'run an import during the pilot',
  connectMeta: 'connect a Facebook or Instagram account',
  manageSettings: 'change workspace settings',
  manageMembers: 'manage team members',
  manageOwners: 'manage owners',
  readAuditLog: 'read the audit log',
  resetDemo: 'reset demo data',
};

/** Roles whose rights require a two-step-verified (aal2) session (D21). */
export const MFA_REQUIRED_ROLES: readonly WorkspaceRole[] = ['owner', 'admin'];

export function roleCan(role: WorkspaceRole | null | undefined, capability: Capability): boolean {
  return role ? PERMISSIONS[capability].includes(role) : false;
}
