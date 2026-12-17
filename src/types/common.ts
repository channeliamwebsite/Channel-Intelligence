export type Platform = 'YouTube' | 'Instagram' | 'Facebook' | 'Meta Ads';

export type Industry =
  | 'Technology'
  | 'Finance'
  | 'Healthcare'
  | 'Education'
  | 'Manufacturing'
  | 'Media'
  | 'Retail'
  | 'Energy & Logistics'
  | 'Real Estate'
  | 'Other'
  | 'Unknown';

export type VerificationStatus =
  | 'human_verified'
  | 'awaiting_review'
  | 'unverified'
  | 'uncertain'
  | 'rejected';

export type IntegrationStatus =
  | 'Not Configured'
  | 'Connected'
  | 'Permission Required'
  | 'App Review Required'
  | 'Unsupported'
  | 'Token Expired'
  | 'Error';

export interface IntegrationItem {
  id: string;
  name: string;
  category: 'Social Ingestion' | 'Database & Backend' | 'AI Intelligence';
  description: string;
  status: IntegrationStatus;
  requiredPermissions: string[];
  configurationStatus: string;
  lastSyncedAt: string | null;
  phaseNote: string;
}

export interface PaginationParams {
  page: number;
  pageSize: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface SortParams<K extends string = string> {
  field: K;
  direction: 'asc' | 'desc';
}
