import { Industry, VerificationStatus } from './common';

export interface LeadershipEvidence {
  id: string;
  profileId?: string;
  executiveName: string;
  claimedRole: string;
  sourceType: string;
  sourceUrl: string;
  confidence: number;
  verificationStatus: VerificationStatus;
  observedAt: string;
}

export interface CompanyResearchHistoryEntry {
  id: string;
  summary: string;
  sourceUrl?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface Company {
  id: string;
  name: string;
  website: string;
  industry: Industry;
  location: string;
  description: string;
  employeeRange: string;
  businessRelevance: 'High' | 'Medium' | 'Low';
  leadershipEvidence: LeadershipEvidence[];
  researchHistory: CompanyResearchHistoryEntry[];
  /** true for demo seed records; false for records loaded from the live database. */
  isDemoData: boolean;
}
