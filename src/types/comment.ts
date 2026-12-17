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
  | 'Product/Service Enquiry'
  | 'General Appreciation'
  | 'Educational Interest'
  | 'Irrelevant/Spam';

export type Sentiment = 'Positive' | 'Neutral' | 'Critical' | 'Inquisitive';

export type BusinessIntentLevel = 'High' | 'Medium' | 'Low' | 'None';

export type ProcessingStatus =
  | 'Classified'
  | 'Queued for Research'
  | 'Reviewed'
  | 'Filtered Out';

export type ContentSourceType =
  | 'YouTube Editorial'
  | 'YouTube Interview'
  | 'YouTube Business Story'
  | 'Instagram Reel'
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
}

export interface CommentIntentSignals {
  businessIntent: BusinessIntentLevel;
  editorialRelevance: number; // 0-100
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
  category: CommentCategory;
  sentiment: Sentiment;
  businessIntent: BusinessIntentLevel;
  signals: CommentIntentSignals;
  industryClassification: Industry;
  relevanceScore: number; // 0-100
  industryKeywords: string[];
  suggestedOpportunity: string;
  likes: number;
  processingStatus: ProcessingStatus;
  isBusinessRelevant: boolean;
  relatedCommentIds: string[];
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
