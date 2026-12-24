import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { Platform } from '../types';
import { analyticsService } from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, useActionRunner } from '../services/actions';
import { useToast } from '../components/common/ToastProvider';
import { EXPORT_NOTE, exportToCsv } from '../utils/formatters';

const COLORS = ['#1E3A8A', '#2563EB', '#3B82F6', '#60A5FA', '#475569', '#94A3B8', '#CBD5E1'];

export const Analytics: React.FC = () => {
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { run: runExport } = useActionRunner();

  const [platform, setPlatform] = useState<Platform | 'All'>('All');
  const [dateRange, setDateRange] = useState<'All' | '7d' | '14d' | '30d'>('All');

  const data = useMemo(() => {
    void version;
    return analyticsService.getAnalytics({ platform, dateRange });
  }, [platform, dateRange, version]);

  const handleExportReport = async () => {
    const rows = data.topContent.map((c) => ({
      sourceId: c.id,
      title: c.title,
      platform: c.platform,
      sourceType: c.sourceType,
      totalComments: c.comments,
      businessRelevant: c.relevantComments,
      highIntent: c.highIntent,
    }));
    // Live mode: the export is recorded in the audit log before the file is produced.
    const logged = await runExport('Export not recorded', () =>
      actions.logExport('analytics', rows.length).then(() => true),
    );
    if (!logged) return;
    exportToCsv(
      'channeliam-analytics-report.csv',
      [
        { key: 'sourceId', label: 'Source ID' },
        { key: 'title', label: 'Content Title' },
        { key: 'platform', label: 'Platform' },
        { key: 'sourceType', label: 'Format' },
        { key: 'totalComments', label: 'Total Comments' },
        { key: 'businessRelevant', label: 'Business Relevant' },
        { key: 'highIntent', label: 'High Intent Signals' },
      ],
      rows,
    );
    notify('Analytics report exported', `Exported performance summary for ${rows.length} content sources.${EXPORT_NOTE}`, 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header & Filters */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Performance Analytics
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Business intelligence reporting across audience interactions, executive demographics, platform conversion, and verification throughput.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter analytics by platform"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as Platform | 'All')}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">All Platforms</option>
            <option value="YouTube">YouTube</option>
            <option value="Instagram">Instagram</option>
            <option value="Facebook">Facebook</option>
            <option value="Meta Ads">Meta Ads</option>
          </select>

          <select
            aria-label="Filter analytics by date range"
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as 'All' | '7d' | '14d' | '30d')}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Date: All Time</option>
            <option value="7d">Last 7 Days</option>
            <option value="14d">Last 14 Days</option>
            <option value="30d">Last 30 Days</option>
          </select>

          <button
            type="button"
            onClick={handleExportReport}
            className="h-9 px-3.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export Report
          </button>
        </div>
      </div>

      {/* Row 1: Comment Volume Over Time + Professional Category Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">Comment Volume Over Time</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Daily total interactions compared against business-relevant volume
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.commentTrend} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderColor: '#E2E8F0', borderRadius: 8, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="comments" name="Collected Comments" stroke="#0F172A" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="businessRelevant" name="Business Relevant" stroke="#2563EB" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Professional Category Distribution
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-2">
            Executive breakdown across unique profiles
          </p>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.professionalDistribution}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={45}
                  outerRadius={72}
                  paddingAngle={2}
                >
                  {data.professionalDistribution.map((entry, idx) => (
                    <Cell key={entry.name} fill={COLORS[idx % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderColor: '#E2E8F0', borderRadius: 8, fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs mt-2">
            {data.professionalDistribution.map((entry, idx) => (
              <div key={entry.name} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-slate-600 truncate">
                  <span
                    className="h-2 w-2 rounded-xs shrink-0"
                    style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                  />
                  <span className="truncate">{entry.name}</span>
                </span>
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {entry.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: Business Lead Generation by Platform + High-Value Profiles by Industry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Business Lead Generation by Platform
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Comments collected vs qualified leads generated per channel
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.platformLeads} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="platform" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderColor: '#E2E8F0', borderRadius: 8, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="totalComments" name="Comments" fill="#CBD5E1" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="qualifiedLeads" name="Qualified Leads" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            High-Value Profiles by Industry
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Sector concentration across India &amp; MENA audience intelligence
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.industryDistribution}
                layout="vertical"
                margin={{ top: 0, right: 16, left: 20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="industry" width={92} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderColor: '#E2E8F0', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" name="Profiles" fill="#1E3A8A" radius={[0, 4, 4, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 3: Lead Qualification Funnel + Verification Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">Lead Qualification Funnel</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Progression from raw audience comments to verified &amp; contacted executives
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.leadFunnel}
                layout="vertical"
                margin={{ top: 0, right: 20, left: 24, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="stage" width={125} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderColor: '#E2E8F0', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" name="Records" fill="#2563EB" radius={[0, 4, 4, 0]} barSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">Verification Performance</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Human verification status distribution across consolidated profiles
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.verificationPerformance} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderColor: '#E2E8F0', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" name="Profiles" radius={[4, 4, 0, 0]} maxBarSize={42}>
                  {data.verificationPerformance.map((entry) => (
                    <Cell
                      key={entry.status}
                      fill={
                        entry.status === 'Human Verified'
                          ? '#16A34A'
                          : entry.status === 'Awaiting Review'
                            ? '#D97706'
                            : entry.status === 'Rejected'
                              ? '#DC2626'
                              : '#64748B'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Top-Performing Content Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Top-Performing Content</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Channeliam videos, reels, posts, and campaigns ranked by high-intent commercial signals
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Content Title</th>
                <th className="py-2.5 px-3">Platform</th>
                <th className="py-2.5 px-3">Format</th>
                <th className="py-2.5 px-3 text-right">Comments</th>
                <th className="py-2.5 px-3 text-right">Business Relevant</th>
                <th className="py-2.5 px-3 text-right">High Intent</th>
                <th className="py-2.5 px-4 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {data.topContent.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-medium text-slate-900">{item.title}</td>
                  <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{item.platform}</td>
                  <td className="py-3 px-3 text-slate-500 whitespace-nowrap">{item.sourceType}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                    {item.comments}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900">
                    {item.relevantComments}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-blue-700">
                    {item.highIntent}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link
                      to={`/comments?sourceId=${item.id}`}
                      className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap"
                    >
                      View Comments
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
