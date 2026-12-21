import {
  Comment,
  Company,
  Industry,
  PersonProfile,
  QualifiedLead,
  SocialIdentity,
} from '../types';
import { demoRepository } from './demoRepository';
import { createId } from '../utils/ids';
import { toSafeExternalUrl } from '../utils/url';
import { CURRENT_ANALYST } from '../data/demoAssets';

export interface CompanyWithStats extends Company {
  associatedProfiles: PersonProfile[];
  associatedIdentities: SocialIdentity[];
  relatedComments: Comment[];
  relatedLeads: QualifiedLead[];
  totalInteractions: number;
}

export interface ICompanyService {
  listAll(filters?: { search?: string; industry?: Industry | 'All' }): CompanyWithStats[];
  getById(id: string): CompanyWithStats | undefined;
  addResearchEntry(companyId: string, summary: string, sourceUrl?: string): void;
}

function hydrateCompany(company: Company): CompanyWithStats {
  const state = demoRepository.getState();
  const associatedProfiles = state.profiles.filter((p) => p.companyId === company.id);
  const profileIds = new Set(associatedProfiles.map((p) => p.id));
  const associatedIdentities = state.socialIdentities.filter(
    (sid) => sid.personProfileId && profileIds.has(sid.personProfileId),
  );
  const relatedComments = state.comments
    .filter((c) => c.commenterId && profileIds.has(c.commenterId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const relatedLeads = state.leads.filter((l) => profileIds.has(l.profileId));

  return {
    ...company,
    associatedProfiles,
    associatedIdentities,
    relatedComments,
    relatedLeads,
    totalInteractions: relatedComments.length,
  };
}

export const companyService: ICompanyService = {
  listAll(filters) {
    const q = (filters?.search ?? '').trim().toLowerCase();
    const ind = filters?.industry ?? 'All';

    return demoRepository
      .getState()
      .companies.filter((c) => {
        if (ind !== 'All' && c.industry !== ind) return false;
        if (q) {
          const hay = `${c.name} ${c.industry} ${c.location} ${c.description}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map(hydrateCompany)
      .sort((a, b) => b.totalInteractions - a.totalInteractions);
  },

  getById(id) {
    const company = demoRepository.getState().companies.find((c) => c.id === id);
    if (!company) return undefined;
    return hydrateCompany(company);
  },

  addResearchEntry(companyId, summary, sourceUrl) {
    demoRepository.update((draft) => {
      const company = draft.companies.find((c) => c.id === companyId);
      if (!company) return;
      company.researchHistory.unshift({
        id: createId('crh'),
        summary: summary.trim(),
        sourceUrl: toSafeExternalUrl(sourceUrl),
        recordedBy: CURRENT_ANALYST.name,
        recordedAt: new Date().toISOString(),
      });
    });
  },
};
