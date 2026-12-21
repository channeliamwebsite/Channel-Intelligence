import { createContext, useContext } from 'react';
import type { WorkspaceMemberRow } from '../auth/backend';

/**
 * Live-mode facts the pages need beyond the store: who is on the team (for
 * assignment and the team roster) and whether data is refreshing. `null` in demo
 * mode. Kept free of Supabase imports so demo builds do not load the client.
 */
export interface LiveContextValue {
  workspaceId: string;
  members: WorkspaceMemberRow[];
  isRefreshing: boolean;
  refetchAll: () => void;
}

export const LiveContext = createContext<LiveContextValue | null>(null);

export function useLive(): LiveContextValue | null {
  return useContext(LiveContext);
}
