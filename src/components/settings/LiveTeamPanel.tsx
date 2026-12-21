/**
 * Live mode only (lazy-loaded): the workspace's real members and open invitations.
 * Every change goes through the 0004 membership functions or the invitation table,
 * which enforce owner/admin rights, MFA and the last-owner rule in the database.
 * Invitations are recorded only: no email is sent until the invitation Edge
 * Function exists.
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Mail, UserMinus, X } from 'lucide-react';
import { Avatar } from '../common/Avatar';
import { useToast } from '../common/ToastProvider';
import { useAuth } from '../../auth/AuthProvider';
import { usePermissions } from '../../auth/usePermissions';
import { ROLE_LABELS, type WorkspaceRole } from '../../auth/permissions';
import { useLive } from '../../services/liveContext';
import { useActionRunner } from '../../services/actions';
import {
  createInvitation,
  fetchOpenInvitations,
  keys,
  removeMember,
  revokeInvitation,
  setMemberRole,
} from '../../backend/api';
import { formatDateTime } from '../../utils/formatters';

const ROLES: WorkspaceRole[] = ['owner', 'admin', 'analyst', 'reviewer', 'viewer'];
const INVITABLE: Exclude<WorkspaceRole, 'owner'>[] = ['admin', 'analyst', 'reviewer', 'viewer'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LiveTeamPanel: React.FC = () => {
  const live = useLive();
  const { user } = useAuth();
  const { can } = usePermissions();
  const { notify } = useToast();
  const { run, pending } = useActionRunner();
  const canManage = can('manageMembers');
  const canManageOwners = can('manageOwners');

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<WorkspaceRole, 'owner'>>('analyst');

  const invitations = useQuery({
    queryKey: keys.invitations(live?.workspaceId ?? 'none'),
    queryFn: fetchOpenInvitations,
    enabled: Boolean(live && canManage),
  });

  if (!live) return null;
  const members = live.members;

  const handleRole = async (userId: string, next: WorkspaceRole, name: string) => {
    const ok = await run('Role not changed', () => setMemberRole(userId, next).then(() => true));
    if (ok) notify('Role updated', `${name} is now ${ROLE_LABELS[next]}.`, 'success');
  };

  const handleRemove = async (userId: string, name: string) => {
    if (!window.confirm(`Remove ${name} from this workspace? They lose access immediately.`)) return;
    const ok = await run('Member not removed', () => removeMember(userId).then(() => true));
    if (ok) notify('Member removed', `${name} no longer has access to this workspace.`, 'info');
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!EMAIL.test(address)) {
      notify('Invalid email address', 'Enter a full email address.', 'warning');
      return;
    }
    const ok = await run('Invitation not created', () => createInvitation(address, role).then(() => true));
    if (!ok) return;
    setEmail('');
    notify(
      'Invitation recorded',
      `${address} can join as ${ROLE_LABELS[role]} after signing up with this address. Invitation emails are not sent yet.`,
      'success',
    );
  };

  const handleRevoke = async (id: string, address: string) => {
    const ok = await run('Invitation not revoked', () => revokeInvitation(id).then(() => true));
    if (ok) notify('Invitation revoked', `${address} can no longer use this invitation.`, 'info');
  };

  return (
    <>
      <div className="divide-y divide-slate-100">
        {members.length === 0 && (
          <div className="px-5 py-4 text-xs text-slate-500">No members found for this workspace.</div>
        )}
        {members.map((m) => {
          const isSelf = m.user_id === user?.id;
          const name = m.full_name || m.email || 'Team member';
          // Owners are changed only by owners; nobody edits themselves here.
          const editable = canManage && !isSelf && (m.role !== 'owner' || canManageOwners);
          return (
            <div key={m.user_id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar name={name} size="sm" />
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{name}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {m.job_title || m.email || 'Workspace member'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {editable ? (
                  <>
                    <select
                      aria-label={`Role for ${name}`}
                      value={m.role}
                      disabled={pending}
                      onChange={(e) => void handleRole(m.user_id, e.target.value as WorkspaceRole, name)}
                      className="h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-700"
                    >
                      {ROLES.filter((r) => r !== 'owner' || canManageOwners).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void handleRemove(m.user_id, name)}
                      title={`Remove ${name}`}
                      aria-label={`Remove ${name}`}
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] font-medium text-slate-500">
                    {isSelf ? `${ROLE_LABELS[m.role]} · You` : ROLE_LABELS[m.role]}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {canManage && (
        <div className="border-t border-slate-200 px-5 py-4 space-y-3">
          <form onSubmit={handleInvite} className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@company.com"
              aria-label="Email address to invite"
              className="flex-1 min-w-[160px] h-8 px-2.5 text-xs border border-slate-200 rounded-md"
            />
            <select
              aria-label="Role for the invitation"
              value={role}
              onChange={(e) => setRole(e.target.value as Exclude<WorkspaceRole, 'owner'>)}
              className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              {/* Only owners may invite admins (enforced by the database). */}
              {INVITABLE.filter((r) => r !== 'admin' || canManageOwners).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={pending}
              className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-xs font-medium text-white inline-flex items-center gap-1.5"
            >
              <Mail className="h-3.5 w-3.5" />
              Invite
            </button>
          </form>
          <p className="text-[11px] text-slate-500">
            Invitations are recorded in the workspace. Emails are not sent yet: share the sign-up link with the invitee yourself.
          </p>
          {invitations.isLoading && (
            <div className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin" /> Loading invitations…
            </div>
          )}
          {invitations.isError && (
            <div className="text-[11px] text-amber-700">Open invitations could not be loaded.</div>
          )}
          {(invitations.data ?? []).length > 0 && (
            <ul className="space-y-1.5">
              {(invitations.data ?? []).map((inv) => (
                <li key={inv.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span className="truncate">
                    {inv.email} · {ROLE_LABELS[inv.role]} · expires {formatDateTime(inv.expires_at)}
                  </span>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void handleRevoke(inv.id, inv.email)}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-red-700"
                  >
                    <X className="h-3 w-3" /> Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
};

export default LiveTeamPanel;
