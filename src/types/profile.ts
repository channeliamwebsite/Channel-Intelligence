import { Industry, Platform, VerificationStatus } from './common';

export type ProfessionalCategory =
  | 'CEO'
  | 'Managing Director'
  | 'Founder'
  | 'Co-founder'
  | 'Entrepreneur'
  | 'Business Owner'
  | 'Investor'
  | 'Chairman'
  | 'Director'
  | 'CTO'
  | 'CFO'
  | 'COO'
  | 'CXO'
  | 'Vice President'
  | 'General Manager'
  | 'Senior Executive'
  | 'Consultant'
  | 'Industry Expert'
  | 'Other'
  | 'Unknown';

export type EvidenceSourceType =
  | 'Public social profile information'
  | 'Company websites'
  | 'Company leadership pages'
  | 'Public professional directories'
  | 'User-supplied URLs';

export type EvidenceOrigin = 'ai_inference' | 'human_verified' | 'user_supplied';

export interface ProfessionalEvidence {
  id: string;
  profileId: string;
  attributeName: string;
  extractedValue: string;
  evidenceUrl: string;
  sourceType: EvidenceSourceType;
  extractedDescription: string;
  confidence: number; // 0-100
  verificationStatus: VerificationStatus;
  origin: EvidenceOrigin;
  /**
   * Live data only: the immutable provenance stored in the database. `origin` above
   * is the display value (shown as human_verified once a reviewer verified it, as
   * in the demo); `recordedOrigin` keeps where the evidence actually came from.
   */
  recordedOrigin?: EvidenceOrigin;
  researchTimestamp: string;
}

export interface ProfileIntelligenceSummary {
  professionalRelevance: string;
  businessRelevance: string;
  potentialOpportunities: string[];
  recommendedFollowUp: string;
  evidenceQuality: 'High' | 'Moderate' | 'Limited' | 'Insufficient';
  aiConfidenceNote: string;
}

export interface ResearchNoteEntry {
  id: string;
  url?: string;
  note: string;
  addedBy: string;
  createdAt: string;
}

export interface PersonProfile {
  id: string;
  fullName: string;
  username: string;
  avatar?: string;
  designation: string; // 'Unknown' if unevidenced
  professionalCategory: ProfessionalCategory;
  companyId: string | null;
  companyName: string; // 'Unknown' if unevidenced
  industry: Industry;
  location: string;
  website?: string;
  socialLinks: { platform: string; url: string }[];
  // Three independent intelligence measures — never blended into one score
  professionalScore: number; // 0-100: seniority & professional relevance
  opportunityScore: number; // 0-100: commercial opportunity for Channeliam
  evidenceConfidence: number; // 0-100: reliability of supporting evidence
  verificationStatus: VerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  platforms: Platform[];
  totalComments: number;
  firstInteraction: string;
  latestInteraction: string;
  isBusinessRelevant: boolean;
  leadPriority: 'A' | 'B' | 'C' | 'D';
  recommendedClassification: ProfessionalCategory;
  intelligenceSummary: ProfileIntelligenceSummary;
  researchNotes: ResearchNoteEntry[];
  /** true for demo seed records; false for records loaded from the live database. */
  isDemoData: boolean;
}
