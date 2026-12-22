import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Link2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  BusinessIntentLevel,
  CRMSyncStatus,
  IdentityMatchStatus,
  IntegrationStatus,
  LeadPriority,
  ResearchJobStatus,
  VerificationStatus,
} from '../../types';
import { verificationStatusLabel } from '../../utils/formatters';

export const VerificationLabel: React.FC<{ status: VerificationStatus }> = ({ status }) => {
  switch (status) {
    case 'human_verified':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          {verificationStatusLabel(status)}
        </span>
      );
    case 'awaiting_review':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          {verificationStatusLabel(status)}
        </span>
      );
    case 'uncertain':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 whitespace-nowrap">
          <HelpCircle className="h-3.5 w-3.5 shrink-0" />
          {verificationStatusLabel(status)}
        </span>
      );
    case 'rejected':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          {verificationStatusLabel(status)}
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          {verificationStatusLabel(status)}
        </span>
      );
  }
};

export const IdentityMatchLabel: React.FC<{ status: IdentityMatchStatus }> = ({ status }) => {
  switch (status) {
    case 'Confirmed':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          Confirmed
        </span>
      );
    case 'Manually linked':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 whitespace-nowrap">
          <Link2 className="h-3.5 w-3.5 shrink-0" />
          Manually linked
        </span>
      );
    case 'Potential':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Potential (Unmerged)
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap">
          <HelpCircle className="h-3.5 w-3.5 shrink-0" />
          Unmatched
        </span>
      );
  }
};

export const PriorityLabel: React.FC<{ priority: LeadPriority }> = ({ priority }) => {
  const styles: Record<LeadPriority, string> = {
    A: 'text-blue-700 font-semibold',
    B: 'text-slate-800 font-medium',
    C: 'text-amber-700 font-medium',
    D: 'text-slate-500 font-normal',
  };
  const labels: Record<LeadPriority, string> = {
    A: 'A · High',
    B: 'B · Medium',
    C: 'C · Research',
    D: 'D · Low',
  };
  return <span className={`text-xs tabular-nums whitespace-nowrap ${styles[priority]}`}>{labels[priority]}</span>;
};

export const IntentLabel: React.FC<{ intent: BusinessIntentLevel | null }> = ({ intent }) => {
  if (!intent) return <span className="text-xs text-slate-400">—</span>;
  const map: Record<BusinessIntentLevel, string> = {
    High: 'text-blue-700 font-semibold',
    Medium: 'text-slate-800 font-medium',
    Low: 'text-slate-500',
    None: 'text-slate-400',
  };
  return <span className={`text-xs whitespace-nowrap ${map[intent]}`}>{intent}</span>;
};

export const CRMSyncLabel: React.FC<{ status: CRMSyncStatus }> = ({ status }) => {
  switch (status) {
    case 'Synced':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          Synced
        </span>
      );
    case 'Approved for CRM':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 whitespace-nowrap">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          Approved for CRM
        </span>
      );
    case 'Pending Approval':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          Pending Approval
        </span>
      );
    case 'Duplicate Detected':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 whitespace-nowrap">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          Duplicate Detected
        </span>
      );
    case 'Sync Failed':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 whitespace-nowrap">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          Sync Failed
        </span>
      );
    default:
      return <span className="text-xs text-slate-500 whitespace-nowrap">Not Synced</span>;
  }
};

export const ResearchStatusLabel: React.FC<{ status: ResearchJobStatus }> = ({ status }) => {
  switch (status) {
    case 'Research completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          Research completed
        </span>
      );
    case 'Research running':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 whitespace-nowrap">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          Research running
        </span>
      );
    case 'Research pending':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          Research pending
        </span>
      );
    case 'Manual review required':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Manual review required
        </span>
      );
    case 'Research failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          Research failed
        </span>
      );
  }
};

export const IntegrationStatusLabel: React.FC<{ status: IntegrationStatus }> = ({ status }) => {
  const colorMap: Record<IntegrationStatus, string> = {
    'Not Configured': 'text-slate-600',
    Connected: 'text-emerald-700',
    'Permission Required': 'text-amber-700',
    'App Review Required': 'text-amber-800',
    Unsupported: 'text-slate-500',
    'Token Expired': 'text-red-700',
    Error: 'text-red-700',
  };

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${colorMap[status]}`}>
      {status === 'Connected' ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
      ) : status === 'Error' || status === 'Token Expired' ? (
        <XCircle className="h-3.5 w-3.5 shrink-0" />
      ) : status === 'Permission Required' || status === 'App Review Required' ? (
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <Clock className="h-3.5 w-3.5 shrink-0" />
      )}
      {status}
    </span>
  );
};
