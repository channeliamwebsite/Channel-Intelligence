import {
  AIAnalysisRecord,
  Comment,
  Company,
  ContentSource,
  CRMContactRecord,
  IntegrationItem,
  NotificationItem,
  PersonProfile,
  ProfessionalEvidence,
  QualifiedLead,
  ResearchJob,
  SocialIdentity,
  VerificationLogEntry,
} from '../types';
import { DEMO_COMMENTS } from '../data/demoComments';
import { DEMO_COMPANIES } from '../data/demoCompanies';
import {
  DEMO_AI_ANALYSES,
  DEMO_CRM_CONTACTS,
  DEMO_INTEGRATIONS,
  DEMO_LEADS,
  DEMO_NOTIFICATIONS,
  DEMO_RESEARCH_JOBS,
  DEMO_VERIFICATION_HISTORY,
} from '../data/demoLeads';
import {
  DEMO_EVIDENCE,
  DEMO_PROFILES,
  DEMO_SOCIAL_IDENTITIES,
} from '../data/demoProfiles';
import { DEMO_CONTENT_SOURCES } from '../data/demoSources';

const STORAGE_KEY = 'channeliam_audience_intel_demo_v2';

export interface WorkspaceSettings {
  workspaceName: string;
  regionFocus: string;
  minBusinessRelevanceForResearch: number;
  highPriorityOpportunityThreshold: number;
  blockAutoMergeByName: boolean;
  blockDuplicateCrmTransfer: boolean;
  requireHumanVerificationBeforeCrm: boolean;
  emailDigestEnabled: boolean;
  verificationAlertsEnabled: boolean;
}

export interface DemoStoreState {
  profiles: PersonProfile[];
  socialIdentities: SocialIdentity[];
  evidence: ProfessionalEvidence[];
  companies: Company[];
  comments: Comment[];
  contentSources: ContentSource[];
  leads: QualifiedLead[];
  crmContacts: CRMContactRecord[];
  researchJobs: ResearchJob[];
  verificationHistory: VerificationLogEntry[];
  aiAnalyses: AIAnalysisRecord[];
  notifications: NotificationItem[];
  integrations: IntegrationItem[];
  settings: WorkspaceSettings;
}

const DEFAULT_SETTINGS: WorkspaceSettings = {
  workspaceName: 'Channeliam · India & MENA Demo',
  regionFocus: 'India & MENA Business Ecosystem',
  minBusinessRelevanceForResearch: 65,
  highPriorityOpportunityThreshold: 85,
  blockAutoMergeByName: true,
  blockDuplicateCrmTransfer: true,
  requireHumanVerificationBeforeCrm: true,
  emailDigestEnabled: true,
  verificationAlertsEnabled: true,
};

function cloneSeedState(): DemoStoreState {
  return JSON.parse(
    JSON.stringify({
      profiles: DEMO_PROFILES,
      socialIdentities: DEMO_SOCIAL_IDENTITIES,
      evidence: DEMO_EVIDENCE,
      companies: DEMO_COMPANIES,
      comments: DEMO_COMMENTS,
      contentSources: DEMO_CONTENT_SOURCES,
      leads: DEMO_LEADS,
      crmContacts: DEMO_CRM_CONTACTS,
      researchJobs: DEMO_RESEARCH_JOBS,
      verificationHistory: DEMO_VERIFICATION_HISTORY,
      aiAnalyses: DEMO_AI_ANALYSES,
      notifications: DEMO_NOTIFICATIONS,
      integrations: DEMO_INTEGRATIONS,
      settings: DEFAULT_SETTINGS,
    }),
  ) as DemoStoreState;
}

type Listener = () => void;

class DemoRepository {
  private state: DemoStoreState;
  private listeners: Set<Listener> = new Set();

  constructor() {
    this.state = this.loadInitialState();
  }

  private loadInitialState(): DemoStoreState {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DemoStoreState>;
        if (
          Array.isArray(parsed.profiles) &&
          parsed.profiles.length > 0 &&
          Array.isArray(parsed.comments) &&
          Array.isArray(parsed.socialIdentities)
        ) {
          return {
            ...cloneSeedState(),
            ...parsed,
            settings: {
              ...DEFAULT_SETTINGS,
              ...(parsed.settings ?? {}),
            },
          };
        }
      }
    } catch {
      // Fallback safely to seed state if storage is unavailable
    }
    return cloneSeedState();
  }

  private persist(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Non-fatal in constrained preview environments
    }
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): DemoStoreState {
    return this.state;
  }

  update(updater: (draft: DemoStoreState) => void): void {
    updater(this.state);
    this.persist();
    this.emit();
  }

  resetDemoData(): void {
    this.state = cloneSeedState();
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    this.persist();
    this.emit();
  }
}

export const demoRepository = new DemoRepository();
