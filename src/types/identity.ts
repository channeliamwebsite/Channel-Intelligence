import { Platform } from './common';

export type IdentityMatchStatus =
  | 'Confirmed'
  | 'Potential'
  | 'Unmatched'
  | 'Manually linked';

export interface SocialIdentity {
  id: string;
  platform: Platform;
  platformUserId: string;
  username: string;
  displayName: string;
  publicProfileUrl: string;
  avatar?: string;
  bioSnippet?: string;
  personProfileId: string | null;
  candidateProfileId?: string | null;
  matchStatus: IdentityMatchStatus;
  matchNote?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  interactionCount: number;
}
