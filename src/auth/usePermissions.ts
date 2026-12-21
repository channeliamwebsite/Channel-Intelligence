import { useCallback } from 'react';
import { useToast } from '../components/common/ToastProvider';
import { useAuth } from './AuthProvider';
import { CAPABILITY_LABELS, ROLE_LABELS, roleCan, type Capability } from './permissions';

/**
 * Role checks for the active workspace.
 *   can(cap)   → boolean, for disabling or hiding controls
 *   guard(cap) → boolean, and explains with a toast when the action is not allowed;
 *                use at the top of a handler: `if (!guard('verify')) return;`
 *
 * With auth off (demo mode) the demo identity is an owner, so nothing is blocked.
 * The database enforces the same rules; this only gives early, clear feedback.
 */
export function usePermissions() {
  const { role } = useAuth();
  const { notify } = useToast();

  const can = useCallback((capability: Capability) => roleCan(role, capability), [role]);

  const guard = useCallback(
    (capability: Capability) => {
      if (roleCan(role, capability)) return true;
      notify(
        'Not available for your role',
        `${role ? ROLE_LABELS[role] : 'Your role'} accounts cannot ${CAPABILITY_LABELS[capability]}. Ask a workspace admin if you need access.`,
        'warning',
      );
      return false;
    },
    [role, notify],
  );

  return { role, can, guard };
}
