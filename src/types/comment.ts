import { Industry, Platform } from './common';

export type CommentCategory =
  | 'Business Interest'
  | 'Partnership Interest'
  | 'Sponsorship Interest'
  | 'Event Interest'
  | 'Business Advisory'
  | 'Editorial Interest'
  | 'Professional Networking'
  | 'Entrepreneurial Interest'
  | 'Investment Interest'
  | 'Product/Service Enquiry'
  | 'General Appreciation'
  | 'Educational Interest'
  | 'Irrelevant/Spam';

export type Sentiment = 'Positive' | 'Neutral' | 'Critical' | 'Inquisitive';

export type BusinessIntentLevel = 'High' | 'Medium' | 'Low' | 'None';

export type ProcessingStatus =
  | 'Pending Classification' // live data only: imported, no AI result yet
  | 'Classified'
  | 'Queued for Research'
  | 'Reviewed'
  | 'Filtered Out';

export type ContentSourceType =
  | 'YouTube Editorial'
  | 'YouTube Interview'
  | 'YouTube Business Story'
  | 'YouTube Video'
  | 'Instagram Reel'
  | 'Instagram Post'
  | 'Facebook Post'
  | 'Meta Campaign';

export interface ContentSource {
  id: string;
  platform: Platform;
  title: string;
  url: string;
  sourceType: ContentSourceType;
  externalContentId: string;
  accountName: string;
  collectionStatus: 'Active' | 'Paused' | 'Disabled' | 'Demo Seed';
  commentsCollected: number;
  lastCollectedAt: string;
  publishedAt: string;
  /** Imported from the platform's API (live mode). `null` = not available, never zero. */
  imported?: {
    thumbnailUrl: string | null;
    viewCount: number | null;
    likeCount: number | null;
    commentCount: number | null;
    ingestionStatus: 'not_synced' | 'in_progress' | 'complete' | 'limited' | 'comments_disabled' | 'unavailable' | 'failed';
    ingestionError: string | null;
  };
}

export interface CommentIntentSignals {
  businessIntent: BusinessIntentLevel | null;
  editorialRelevance: number | null; // 0-100
  partnershipInterest: boolean;
  sponsorshipInterest: boolean;
  eventInterest: boolean;
  advisoryInterest: boolean;
}

export interface Comment {
  id: string;
  interactionType: 'comment' | 'reply';
  parentCommentId?: string | null;
  platform: Platform;
  commentText: string;
  socialIdentityId: string;
  commenterId: string | null; // Consolidated PersonProfile ID when Confirmed or Manually linked
  contentSourceId: string;
  // These five are null while processingStatus is 'Pending Classification'.
  category: CommentCategory | null;
  sentiment: Sentiment | null;
  businessIntent: BusinessIntentLevel | null;
  signals: CommentIntentSignals;
  industryClassification: Industry;
  relevanceScore: number | null; // 0-100
  industryKeywords: string[];
  suggestedOpportunity: string;
  likes: number;
  processingStatus: ProcessingStatus;
  isBusinessRelevant: boolean;
  relatedCommentIds: string[];
  /** Set when a full re-read no longer found the comment on the platform. */
  removedFromSourceAt?: string | null;
  createdAt: string;
}

export interface AIAnalysisRecord {
  id: string;
  targetType: 'comment' | 'profile';
  targetId: string;
  modelLabel: string;
  summary: string;
  confidence: number;
  extractedSignals: string[];
  analyzedAt: string;
}
