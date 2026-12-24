import { LeadPriority, VerificationStatus } from '../types';
import { dataSource } from '../lib/runtimeConfig';

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'UN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return formatDate(iso);
}

export function verificationStatusLabel(status: VerificationStatus): string {
  switch (status) {
    case 'human_verified':
      return 'Human Verified';
    case 'awaiting_review':
      return 'Awaiting Review';
    case 'unverified':
      return 'AI Inferred · Unverified';
    case 'uncertain':
      return 'Uncertain';
    case 'rejected':
      return 'Rejected';
  }
}

export function priorityDescription(priority: LeadPriority): string {
  switch (priority) {
    case 'A':
      return 'A · High Priority';
    case 'B':
      return 'B · Medium Priority';
    case 'C':
      return 'C · Research Required';
    case 'D':
      return 'D · Low Priority';
  }
}

/**
 * Exported files are to be deleted within 2 days: YouTube data in them can already be
 * 28 days old, and YouTube allows 30. The app cannot delete them, so the name says when.
 */
const EXPORT_KEEP_DAYS = 2;

/** Live data only: adds the date by which the file must be deleted to its name. */
export function exportFileName(name: string): string {
  if (dataSource !== 'supabase') return name;
  const d = new Date(Date.now() + EXPORT_KEEP_DAYS * 86_400_000);
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return name.replace(/(\.csv)?$/, `_delete-by-${day}.csv`);
}

/** Live data only: reminder shown after an export. */
export const EXPORT_NOTE = dataSource === 'supabase'
  ? ` Delete the file within ${EXPORT_KEEP_DAYS} days. The app cannot delete it for you.`
  : '';

export function exportToCsv<T extends Record<string, unknown>>(
  filename: string,
  headers: { key: keyof T; label: string }[],
  rows: T[],
): void {
  const escapeCell = (val: unknown): string => {
    let str = val === null || val === undefined ? '' : String(val);
    // Neutralise spreadsheet formula injection: text starting with = + - @ (or a
    // tab / carriage return) would be executed by Excel or Sheets. Plain numbers
    // such as -12 are left untouched.
    if (typeof val !== 'number' && /^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headerLine = headers.map((h) => escapeCell(h.label)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCell(row[h.key])).join(','),
  );
  const csvContent = '\uFEFF' + [headerLine, ...dataLines].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', exportFileName(filename.endsWith('.csv') ? filename : `${filename}.csv`));
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
