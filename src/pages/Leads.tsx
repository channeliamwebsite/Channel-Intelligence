import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  FileText,
  Link2,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CRMSyncStatus, LeadPriority, LeadStatus, QualifiedLead } from '../types';
import { TEAM_MEMBERS } from '../data/demoAssets';
import { leadService, personProfileService } from '../services';
import { actions, isLive, useActionRunner } from '../services/actions';
import { useLive } from '../services/liveContext';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { Avatar } from '../components/common/Avatar';
import {
  CRMSyncLabel,
  PriorityLabel,
  VerificationLabel,
} from '../components/common/StatusText';
import { ScoreCell } from '../components/common/ScoreMetric';
import { EmptyState } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { usePermissions } from '../auth/usePermissions';
import { EXPORT_NOTE, exportToCsv, formatDateTime, verificationStatusLabel } from '../utils/formatters';

const LEAD_STATUSES: LeadStatus[] = [
  'New',
  'Awaiting Verification',
  'Qualified',
  'Contacted',
  'Interested',
  'Converted',
  'Rejected',
];

const CRM_STATUSES: CRMSyncStatus[] = [
  'Not Synced',
  'Pending Approval',
  'Approved for CRM',
  'Synced',
  'Duplicate Detected',
  'Sync Failed',
];

export const Leads: React.FC = () => {
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { run: runExport } = useActionRunner();
  const { can, guard } = usePermissions();
  const { run, pending } = useActionRunner();
  const liveData = useLive();
  // Demo: the demo team roster (names). Live: the workspace's real members (user ids).
  const assigneeOptions = useMemo(
    () =>
      isLive
        ? [
            { value: '', label: 'Unassigned' },
            ...(liveData?.members ?? []).map((m) => ({ value: m.user_id, label: m.full_name || m.email || 'Team member' })),
          ]
        : TEAM_MEMBERS.map((member) => ({ value: member, label: member })),
    [liveData],
  );

  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<LeadPriority | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<LeadStatus | 'All'>('All');
  const [crmFilter, setCrmFilter] = useState<CRMSyncStatus | 'All'>('All');

  const [notesLeadId, setNotesLeadId] = useState<string | null>(null);
  const [newNoteText, setNewNoteText] = useState('');

  const leads = useMemo(() => {
    void version;
    return leadService.listAll();
  }, [version]);

  const profileMap = useMemo(() => {
    void version;
    return new Map(personProfileService.listAll().map((p) => [p.id, p]));
  }, [version]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads
      .filter((lead) => {
        const prof = profileMap.get(lead.profileId);
        if (priorityFilter !== 'All' && lead.priority !== priorityFilter) return false;
        if (statusFilter !== 'All' && lead.status !== statusFilter) return false;
        if (crmFilter !== 'All' && lead.crmSyncStatus !== crmFilter) return false;
        if (q) {
          const hay = `${prof?.fullName ?? ''} ${prof?.designation ?? ''} ${prof?.companyName ?? ''} ${prof?.industry ?? ''} ${lead.suggestedChanneliamTrack} ${lead.assignedTo}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.opportunityScore - a.opportunityScore);
  }, [leads, profileMap, search, priorityFilter, statusFilter, crmFilter]);

  const activeNotesLead: QualifiedLead | undefined = useMemo(() => {
    void version;
    return notesLeadId ? leadService.getById(notesLeadId) : undefined;
  }, [notesLeadId, version]);

  const handleApproveCrm = async (leadId: string) => {
    if (!guard('approveCrm')) return;
    const res = await run('CRM approval failed', () => actions.approveLeadForCrm(leadId));
    if (!res) return;
    if (res.status === 'Duplicate Detected') {
      notify('Duplicate CRM contact prevented', res.message, 'warning');
    } else if (res.status === 'Approved for CRM') {
      notify('Approved for CRM transfer', res.message, 'success');
    } else {
      notify('CRM transfer blocked', res.message, 'warning');
    }
  };

  const handleLinkDuplicateCrm = async (leadId: string, crmId: string) => {
    if (!guard('approveCrm')) return;
    const ok = await run('Could not link CRM contact', () => actions.linkLeadToCrmContact(leadId, crmId).then(() => true));
    if (!ok) return;
    notify(
      'Linked to existing CRM contact',
      `Mapped lead to ${crmId} without creating a duplicate record.`,
      'success',
    );
  };

  const handleVerifyInline = async (profileId: string, name: string) => {
    if (!guard('verify')) return;
    const ok = await run('Verification failed', () =>
      actions
        .reviewProfile(profileId, 'Approved', 'Verified from Lead Qualification workspace.')
        .then(() => true),
    );
    if (!ok) return;
    notify('Profile verified', `${name} is now Human Verified and Qualified.`, 'success');
  };

  const handleAddNote = async (e: React.FormEvent) => {
    if (!guard('manageLeads')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    if (!notesLeadId || !newNoteText.trim()) return;
    const ok = await run('Note not saved', () => actions.addLeadNote(notesLeadId, newNoteText).then(() => true));
    if (!ok) return;
    setNewNoteText('');
    notify('Lead note saved', 'Timestamped note recorded on lead.', 'success');
  };

  const handleExportCsv = async () => {
    const rows = filteredLeads.map((l) => {
      const p = profileMap.get(l.profileId);
      return {
        leadId: l.id,
        name: p?.fullName ?? l.profileId,
        designation: p?.designation ?? 'Unknown',
        company: p?.companyName ?? 'Unknown',
        industry: p?.industry ?? 'Unknown',
        professionalScore: l.professionalScore,
        opportunityScore: l.opportunityScore,
        evidenceConfidence: l.evidenceConfidence,
        priority: l.priority,
        verification: p ? verificationStatusLabel(p.verificationStatus) : 'Unknown',
        status: l.status,
        crmSyncStatus: l.crmSyncStatus,
        crmExternalId: l.crmExternalId ?? '',
        assignedTo: l.assignedTo,
        opportunityTrack: l.suggestedChanneliamTrack,
      };
    });

    // Live mode: the export is recorded in the audit log before the file is produced.
    const logged = await runExport('Export not recorded', () =>
      actions.logExport('qualified_leads', rows.length).then(() => true),
    );
    if (!logged) return;
    exportToCsv(
      'channeliam-qualified-leads.csv',
      [
        { key: 'leadId', label: 'Lead ID' },
        { key: 'name', label: 'Name' },
        { key: 'designation', label: 'Designation' },
        { key: 'company', label: 'Company' },
        { key: 'industry', label: 'Industry' },
        { key: 'professionalScore', label: 'Professional Score' },
        { key: 'opportunityScore', label: 'Opportunity Score' },
        { key: 'evidenceConfidence', label: 'Evidence Confidence (%)' },
        { key: 'priority', label: 'Priority' },
        { key: 'verification', label: 'Verification' },
        { key: 'status', label: 'Lead Status' },
        { key: 'crmSyncStatus', label: 'CRM Sync Status' },
        { key: 'crmExternalId', label: 'CRM ID' },
        { key: 'assignedTo', label: 'Assigned To' },
        { key: 'opportunityTrack', label: 'Suggested Track' },
      ],
      rows,
    );
    notify('Leads exported', `Downloaded ${rows.length} leads to CSV.${EXPORT_NOTE}`, 'success');
  };

  const counts = {
    total: leads.length,
    priorityA: leads.filter((l) => l.priority === 'A').length,
    approvedOrSyncedCrm: leads.filter(
      (l) => l.crmSyncStatus === 'Approved for CRM' || l.crmSyncStatus === 'Synced',
    ).length,
    awaitingVerification: leads.filter((l) => l.status === 'Awaiting Verification').length,
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Qualified Leads &amp; CRM Transfer
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Independent Professional Score, Opportunity Score, and Evidence Confidence with duplicate-safe CRM transfer approvals.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="h-9 px-3.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          <Download className="h-3.5 w-3.5" />
          Export Leads CSV
        </button>
      </div>

      {/* Summary & Scoring Discipline Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Total Leads</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {counts.total}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">{isLive ? 'Commercial pipeline' : 'Demo commercial pipeline'}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Priority A · High</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {counts.priorityA}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Senior decision-makers with strong intent</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Awaiting Verification</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {counts.awaitingVerification}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Blocked from CRM push until verified</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">CRM Approved / Synced</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {counts.approvedOrSyncedCrm}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Duplicate contact guard active</div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search lead name, company, opportunity track, or owner..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as LeadPriority | 'All')}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Priority: All</option>
            <option value="A">A · High Priority</option>
            <option value="B">B · Medium Priority</option>
            <option value="C">C · Research Required</option>
            <option value="D">D · Low Priority</option>
          </select>

          <select
            aria-label="Filter by lead status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as LeadStatus | 'All')}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Lead Status: All</option>
            {LEAD_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by CRM sync status"
            value={crmFilter}
            onChange={(e) => setCrmFilter(e.target.value as CRMSyncStatus | 'All')}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">CRM Sync: All</option>
            {CRM_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Leads Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filteredLeads.length === 0 ? (
          <EmptyState
            title="No leads match these filters"
            description="Adjust your search query or clear the priority, status, or CRM filter."
            actionLabel="Reset Filters"
            onAction={() => {
              setSearch('');
              setPriorityFilter('All');
              setStatusFilter('All');
              setCrmFilter('All');
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Lead &amp; Opportunity</th>
                  <th className="py-2.5 px-3">Company &amp; Industry</th>
                  <th className="py-2.5 px-3 text-right">Prof.</th>
                  <th className="py-2.5 px-3 text-right">Opp.</th>
                  <th className="py-2.5 px-3 text-right">Conf.</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3">Verification</th>
                  <th className="py-2.5 px-3">Lead Status</th>
                  <th className="py-2.5 px-3">Owner</th>
                  <th className="py-2.5 px-3">CRM Sync</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredLeads.map((lead) => {
                  const profile = profileMap.get(lead.profileId);
                  if (!profile) return null;

                  return (
                    <tr key={lead.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 align-top">
                        <div className="flex items-start gap-2.5 min-w-[190px]">
                          <Avatar name={profile.fullName} src={profile.avatar} size="sm" />
                          <div className="min-w-0">
                            <Link
                              to={`/profiles/${profile.id}`}
                              className="font-semibold text-slate-900 hover:text-blue-700 hover:underline block whitespace-nowrap"
                            >
                              {profile.fullName}
                            </Link>
                            <div className="text-[11px] text-slate-600 whitespace-nowrap">
                              {profile.designation}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate max-w-[210px] mt-0.5">
                              {lead.suggestedChanneliamTrack}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        {profile.companyId ? (
                          <Link
                            to={`/companies/${profile.companyId}`}
                            className="font-medium text-slate-800 hover:text-blue-700 hover:underline block"
                          >
                            {profile.companyName}
                          </Link>
                        ) : (
                          <span className="text-slate-700 block">{profile.companyName}</span>
                        )}
                        <span className="text-[11px] text-slate-400">{profile.industry}</span>
                      </td>
                      <td className="py-3 px-3 align-top text-right">
                        <ScoreCell value={lead.professionalScore} tone="professional" />
                      </td>
                      <td className="py-3 px-3 align-top text-right">
                        <ScoreCell value={lead.opportunityScore} tone="opportunity" />
                      </td>
                      <td className="py-3 px-3 align-top text-right">
                        <ScoreCell value={lead.evidenceConfidence} suffix="%" tone="confidence" />
                      </td>
                      <td className="py-3 px-3 align-top">
                        <PriorityLabel priority={lead.priority} />
                      </td>
                      <td className="py-3 px-3 align-top">
                        <div className="flex flex-col items-start gap-1">
                          <VerificationLabel status={profile.verificationStatus} />
                          {profile.verificationStatus !== 'human_verified' && (
                            <button
                              type="button"
                              onClick={() => handleVerifyInline(profile.id, profile.fullName)}
                              className="text-[11px] font-medium text-emerald-700 hover:underline inline-flex items-center gap-1"
                            >
                              <ShieldCheck className="h-3 w-3" />
                              Verify now
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <select
                          aria-label={`Change lead status for ${profile.fullName}`}
                          value={lead.status}
                          disabled={!can('manageLeads') || pending}
                          onChange={async (e) => {
                            const next = e.target.value as LeadStatus;
                            const ok = await run('Lead status not changed', () =>
                              actions.updateLeadStatus(lead.id, next).then(() => true),
                            );
                            if (ok) notify('Lead status updated', `${profile.fullName} → ${next}`, 'success');
                          }}
                          className="h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-800"
                        >
                          {LEAD_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <select
                          aria-label={`Assign owner for ${profile.fullName}`}
                          value={isLive ? lead.assignedToId ?? '' : lead.assignedTo}
                          disabled={!can('manageLeads') || pending}
                          onChange={async (e) => {
                            const value = e.target.value;
                            const label = assigneeOptions.find((o) => o.value === value)?.label ?? value;
                            const ok = await run('Lead owner not changed', () =>
                              actions.assignLead(lead.id, value).then(() => true),
                            );
                            if (ok) notify('Lead owner updated', `Assigned ${profile.fullName} to ${label}.`, 'info');
                          }}
                          className="h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-700"
                        >
                          {assigneeOptions.map((option) => (
                            <option key={option.value || 'unassigned'} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <div className="space-y-1">
                          <CRMSyncLabel status={lead.crmSyncStatus} />
                          {lead.crmExternalId && (
                            <div className="font-mono text-[10px] text-slate-400">
                              {lead.crmExternalId}
                            </div>
                          )}
                          {lead.crmDuplicateReason && (
                            <div className="text-[10px] text-red-700 max-w-[180px] leading-snug">
                              {lead.crmDuplicateReason}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {lead.crmSyncStatus === 'Duplicate Detected' && lead.crmExternalId ? (
                            <button
                              type="button"
                              onClick={() => handleLinkDuplicateCrm(lead.id, lead.crmExternalId!)}
                              className="h-7 px-2.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-medium text-amber-900 inline-flex items-center gap-1 whitespace-nowrap"
                              title="Link to existing CRM contact without duplicating"
                            >
                              <Link2 className="h-3 w-3" />
                              Link {lead.crmExternalId}
                            </button>
                          ) : lead.crmSyncStatus !== 'Synced' &&
                            lead.crmSyncStatus !== 'Approved for CRM' ? (
                            <button
                              type="button"
                              onClick={() => handleApproveCrm(lead.id)}
                              className="h-7 px-2.5 rounded bg-slate-900 hover:bg-slate-800 text-[11px] font-medium text-white inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <Send className="h-3 w-3" />
                              Approve CRM
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 px-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => setNotesLeadId(lead.id)}
                            className="h-7 px-2 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap"
                            title="Add or view notes"
                          >
                            <FileText className="h-3 w-3" />
                            {lead.notes.length}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Duplicate Guard Info Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex items-start gap-3 text-xs text-slate-600">
        <ShieldAlert className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
        <div>
          <span className="font-semibold text-slate-900">CRM Duplicate Prevention Active:</span>{' '}
          Approving a lead for CRM transfer checks existing CRM records by Consolidated Profile ID, Name + Company, and Linked Social Handles.{' '}
          {isLive ? (
            <>Only reviewers, admins and owners can approve, and only for human-verified profiles.</>
          ) : (
            <>Try clicking <strong>Approve CRM</strong> on <strong>Vikramaditya Deshmukh</strong> to test duplicate detection against legacy CRM record <code className="font-mono text-slate-800">CRM-CHM-3988</code>.</>
          )}
        </div>
      </div>

      {/* Notes Drawer Modal */}
      {activeNotesLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setNotesLeadId(null)} />
          <div className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Lead Notes · {profileMap.get(activeNotesLead.profileId)?.fullName}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {activeNotesLead.suggestedChanneliamTrack}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNotesLeadId(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <form onSubmit={handleAddNote} className="space-y-2.5">
                <textarea
                  rows={3}
                  required
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  placeholder="Add outreach update, sponsorship notes, or executive follow-up details..."
                  className="w-full p-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500 resize-none"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="h-8 px-3.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Note
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-200 pt-3 max-h-64 overflow-y-auto space-y-2.5">
                {activeNotesLead.notes.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-4">
                    No notes recorded for this lead yet.
                  </p>
                ) : (
                  activeNotesLead.notes.map((n) => (
                    <div
                      key={n.id}
                      className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs"
                    >
                      <p className="text-slate-800 leading-relaxed">{n.content}</p>
                      <div className="text-[11px] text-slate-400 mt-1.5">
                        {n.author} · {formatDateTime(n.createdAt)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
