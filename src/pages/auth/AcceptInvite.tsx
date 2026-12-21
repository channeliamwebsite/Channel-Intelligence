import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import type { PendingInvitation } from '../../auth/backend';
import { ROLE_LABELS } from '../../auth/permissions';
import { formatDate } from '../../utils/formatters';
import { AuthLayout, Notice, PrimaryButton } from './AuthLayout';

/**
 * Lists invitations addressed to the signed-in, email-confirmed user and accepts
 * them through the accept_invitation database function, which re-checks the email,
 * expiry and revocation server-side. Invitations are created by admins; this page
 * never sends one.
 */
export const AcceptInvite: React.FC = () => {
  const { backend, status, email, memberships, refresh, signOut, selectWorkspace } = useAuth();
  const navigate = useNavigate();
  const [invites, setInvites] = useState<PendingInvitation[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!backend) return;
    try {
      setInvites(await backend.myPendingInvitations());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your invitations.');
      setInvites([]);
    }
  }, [backend]);

  useEffect(() => {
    if (status === 'noWorkspace' || status === 'ready' || status === 'mfaEnroll') void load();
  }, [status, load]);

  if (status === 'loading') return null;
  if (status === 'signedOut') return <Navigate to="/login?next=%2Faccept-invite" replace />;
  if (status === 'emailUnconfirmed') return <Navigate to="/auth/verify-email" replace />;
  if (status === 'mfaVerify') return <Navigate to="/auth/mfa?next=%2Faccept-invite" replace />;

  const accept = async (inv: PendingInvitation) => {
    if (!backend) return;
    setBusyId(inv.invitation_id);
    setError(null);
    const res = await backend.acceptInvitation(inv.invitation_id);
    setBusyId(null);
    if (res.error) {
      setError(res.error);
      void load();
      return;
    }
    selectWorkspace(inv.workspace_id);
    await refresh();
    navigate('/dashboard', { replace: true });
  };

  const hasWorkspace = memberships.length > 0;

  return (
    <AuthLayout
      title={invites && invites.length > 0 ? 'Join your workspace' : 'No workspace access yet'}
      subtitle={`Signed in as ${email}`}
      footer={
        <div className="flex justify-center gap-4">
          {hasWorkspace && (
            <button type="button" onClick={() => navigate('/dashboard')} className="text-slate-600 hover:text-slate-900">
              Back to the app
            </button>
          )}
          <button type="button" onClick={() => void signOut()} className="text-slate-600 hover:text-slate-900">
            Sign out
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Notice tone="error">{error}</Notice>}
        {invites === null ? (
          <div className="text-xs text-slate-500 text-center py-4">Checking your invitations…</div>
        ) : invites.length === 0 ? (
          <Notice tone="info">
            There is no open invitation for {email}. Ask a workspace owner or admin to invite this email
            address, then open the link in the invitation email.
          </Notice>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
            {invites.map((inv) => (
              <li key={inv.invitation_id} className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">{inv.workspace_name}</div>
                  <div className="text-[11px] text-slate-500">
                    Role: {ROLE_LABELS[inv.role]} · expires {formatDate(inv.expires_at)}
                  </div>
                </div>
                <PrimaryButton
                  type="button"
                  className="!w-auto shrink-0"
                  busy={busyId === inv.invitation_id}
                  disabled={busyId !== null}
                  onClick={() => void accept(inv)}
                >
                  Accept
                </PrimaryButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AuthLayout>
  );
};
