import { IdentityMatchStatus, SocialIdentity } from '../types';
import { demoRepository } from './demoRepository';
import { createId } from '../utils/ids';
import { CURRENT_ANALYST } from '../data/demoAssets';

export interface ISocialIdentityService {
  listAll(): SocialIdentity[];
  getById(id: string): SocialIdentity | undefined;
  getByProfileId(profileId: string): SocialIdentity[];
  getPotentialMatchesForProfile(profileId: string): SocialIdentity[];
  getUnmatchedIdentities(): SocialIdentity[];
  linkIdentityToProfile(
    identityId: string,
    profileId: string,
    mode: 'Confirmed' | 'Manually linked',
    note?: string,
  ): SocialIdentity | undefined;
  unlinkIdentity(identityId: string, reason?: string): SocialIdentity | undefined;
}

export const socialIdentityService: ISocialIdentityService = {
  listAll() {
    return demoRepository.getState().socialIdentities;
  },

  getById(id: string) {
    return demoRepository.getState().socialIdentities.find((i) => i.id === id);
  },

  getByProfileId(profileId: string) {
    return demoRepository
      .getState()
      .socialIdentities.filter((i) => i.personProfileId === profileId);
  },

  getPotentialMatchesForProfile(profileId: string) {
    return demoRepository
      .getState()
      .socialIdentities.filter(
        (i) => i.matchStatus === 'Potential' && i.candidateProfileId === profileId,
      );
  },

  getUnmatchedIdentities() {
    return demoRepository
      .getState()
      .socialIdentities.filter(
        (i) => i.matchStatus === 'Unmatched' || i.matchStatus === 'Potential',
      );
  },

  linkIdentityToProfile(
    identityId: string,
    profileId: string,
    mode: 'Confirmed' | 'Manually linked',
    note?: string,
  ) {
    let updated: SocialIdentity | undefined;
    demoRepository.update((draft) => {
      const identity = draft.socialIdentities.find((i) => i.id === identityId);
      const profile = draft.profiles.find((p) => p.id === profileId);
      if (!identity || !profile) return;

      identity.personProfileId = profileId;
      identity.candidateProfileId = null;
      identity.matchStatus = mode as IdentityMatchStatus;
      identity.matchNote =
        note ||
        `${mode} by ${CURRENT_ANALYST.name} after reviewing platform profile evidence.`;

      // Update associated comments to point to the consolidated profile
      draft.comments.forEach((c) => {
        if (c.socialIdentityId === identityId) {
          c.commenterId = profileId;
        }
      });

      // Ensure platform & social link are reflected on the consolidated profile
      if (!profile.platforms.includes(identity.platform)) {
        profile.platforms.push(identity.platform);
      }
      if (!profile.socialLinks.some((s) => s.url === identity.publicProfileUrl)) {
        profile.socialLinks.push({
          platform: identity.platform,
          url: identity.publicProfileUrl,
        });
      }
      profile.totalComments = draft.comments.filter(
        (c) => c.commenterId === profileId,
      ).length;

      draft.notifications.unshift({
        id: createId('notif'),
        title: `Social identity ${mode.toLowerCase()}`,
        description: `${identity.platform} account ${identity.username} linked to ${profile.fullName}.`,
        category: 'identity',
        targetRoute: `/profiles/${profileId}`,
        createdAt: new Date().toISOString(),
        read: false,
      });

      updated = { ...identity };
    });
    return updated;
  },

  unlinkIdentity(identityId: string, reason?: string) {
    let updated: SocialIdentity | undefined;
    demoRepository.update((draft) => {
      const identity = draft.socialIdentities.find((i) => i.id === identityId);
      if (!identity) return;
      const previousProfileId = identity.personProfileId;
      identity.personProfileId = null;
      identity.matchStatus = 'Unmatched';
      identity.matchNote =
        reason || `Unlinked by ${CURRENT_ANALYST.name} — kept independent.`;

      draft.comments.forEach((c) => {
        if (c.socialIdentityId === identityId) {
          c.commenterId = null;
        }
      });

      if (previousProfileId) {
        const profile = draft.profiles.find((p) => p.id === previousProfileId);
        if (profile) {
          profile.totalComments = draft.comments.filter(
            (c) => c.commenterId === previousProfileId,
          ).length;
        }
      }
      updated = { ...identity };
    });
    return updated;
  },
};
