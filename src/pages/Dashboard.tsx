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
import { ArrowRight, Filter } from 'lucide-react';
import { Platform } from '../types';
import {
  analyticsService,
  companyService,
  leadService,
  personProfileService,
  researchJobService,
  verificationService,
} from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { isLive } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import { PriorityLabel, VerificationLabel } from '../components/common/StatusText';
import { formatRelativeTime } from '../utils/formatters';

const DONUT_COLORS = [
  '#1E3A8A',
  '#2563EB',
  '#3B82F6',
  '#60A5FA',
  '#475569',
  '#94A3B8',
  '#CBD5E1',
];

export const Dashboard: React.FC = () => {
  const version = useRepositoryVersion();
  const [platform, setPlatform] = useState<Platform | 'All'>('All');
  const [dateRange, setDateRange] = useState<'All' | '7d' | '14d' | '30d'>('All');

  const analytics = useMemo(() => {
    void version;
    return analyticsService.getAnalytics({ platform, dateRange });
  }, [platform, dateRange, version]);

  const highPriorityLeads = useMemo(() => {
    void version;
    const profilesById = new Map(personProfileService.listAll().map((p) => [p.id, p]));
    return leadService
      .listAll()
      .filter((l) => l.priority === 'A')
      .map((lead) => ({
        lead,
        profile: profilesById.get(lead.profileId),
      }))
      .filter((item) => {
        if (!item.profile) return false;
        if (platform !== 'All' && !item.profile.platforms.includes(platform)) return false;
        return true;
      })
      .slice(0, 7);
  }, [platform, version]);

  const recentActivity = useMemo(() => {
    void version;
    const verHistory = verificationService.getHistory().slice(0, 3);
    const jobs = researchJobService.listAll();
    const awaitingCount = personProfileService.getMetrics().awaitingVerification;
    const companiesCount = companyService.listAll().length;

    const feed: { id: string; title: string; detail: string; time: string; route: string }[] = [
      {
        id: 'act-queue',
        title: `${awaitingCount} profiles awaiting human verification`,
        detail: 'AI-extracted designations and companies require analyst sign-off before CRM transfer.',
        time: 'Active queue',
        route: '/verification',
      },
      {
        id: 'act-research',
        title: `${jobs.filter((j) => j.status === 'Research pending' || j.status === 'Research running').length} active jobs in AI Research Queue`,
        detail: `${jobs.filter((j) => j.status === 'Research failed').length} failed jobs ready for retry · Selective business relevance filter enabled.`,
        time: 'Live pipeline',
        route: '/research',
      },
      ...verHistory.map((v) => ({
        id: v.id,
        title: `${v.action}: ${v.profileName}`,
        detail: v.note,
        time: formatRelativeTime(v.timestamp),
        route: `/profiles/${v.profileId}`,
      })),
      // Demo narrative only; live mode never shows text that is not derived from live records.
      ...(isLive
        ? [
            {
              id: 'act-companies',
              title: `${companiesCount} companies mapped`,
              detail: 'Organizations linked to profiles in this workspace.',
              time: 'Workspace',
              route: '/companies',
            },
          ]
        : [
            {
              id: 'act-companies',
              title: `${companiesCount} India & MENA companies mapped`,
              detail: 'Multiple leadership profiles linked across Malabar Cloud, Zayra Pay, and Crescent Dune Ventures.',
              time: 'Demo Seed',
              route: '/companies',
            },
          ]),
    ];
    return feed.slice(0, 6);
  }, [version]);

  const kpiCards = [
    {
      label: 'Total Comments',
      value: analytics.kpis.totalComments,
      sub: 'Across YouTube, Instagram, Facebook & Meta Ads',
      to: '/comments',
    },
    {
      label: 'Unique Profiles',
      value: analytics.kpis.uniqueProfiles,
      sub: isLive
        ? 'Consolidated person profiles'
        : 'Consolidated person profiles (55 social identities)',
      to: '/profiles',
    },
    {
      label: 'Potential Business Leads',
      value: analytics.kpis.potentialBusinessLeads,
      sub: 'Filtered by commercial & editorial relevance',
      to: '/profiles',
    },
    {
      label: 'Verified Professionals',
      value: analytics.kpis.verifiedProfessionals,
      sub: 'Human-verified executive & founder records',
      to: '/verification',
    },
    {
      label: 'High Priority Leads',
      value: analytics.kpis.highPriorityLeads,
      sub: 'Priority A · Strong seniority & opportunity fit',
      to: '/leads',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Filters */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Audience Intelligence Overview
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {isLive
              ? 'Live workspace data · All metrics reflect the records in this workspace.'
              : 'Demonstration dataset · India & MENA business ecosystem · All metrics dynamically reflect workspace edits.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 mr-1">
            <Filter className="h-3.5 w-3.5" />
            Filters
          </div>
          <select
            aria-label="Filter dashboard by platform"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as Platform | 'All')}
            className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-500"
          >
            <option value="All">All Platforms</option>
            <option value="YouTube">YouTube</option>
            <option value="Instagram">Instagram</option>
            <option value="Facebook">Facebook</option>
            <option value="Meta Ads">Meta Ads</option>
          </select>

          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md border border-slate-200">
            {(['All', '7d', '14d', '30d'] as const).map((range) => (
              <button
                key={range}
                type="button"
                onClick={() => setDateRange(range)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  dateRange === range
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {range === 'All' ? 'All Time' : `Last ${range}`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Top 5 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {kpiCards.map((card) => (
          <Link
            key={card.label}
            to={card.to}
            className="bg-white border border-slate-200 rounded-lg p-4 hover:border-slate-300 transition-colors group"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500">{card.label}</span>
              {!isLive && <span className="text-[10px] font-medium text-slate-400">Demo</span>}
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums tracking-tight">
              {card.value.toLocaleString()}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">{card.sub}</p>
          </Link>
        ))}
      </div>

      {/* Row 1 Charts: Comment Collection Trend + Professional Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Comment Collection Trend</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isLive
                  ? 'Daily collected comments vs business-relevant interactions'
                  : 'Daily collected comments vs business-relevant interactions (Demo data)'}
              </p>
            </div>
            <Link
              to="/comments"
              className="text-xs font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 whitespace-nowrap"
            >
              View Comments
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={analytics.commentTrend} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line
                  type="monotone"
                  dataKey="comments"
                  name="Total Comments"
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#0F172A' }}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="businessRelevant"
                  name="Business Relevant"
                  stroke="#2563EB"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#2563EB' }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Professional Distribution</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Consolidated profiles by executive classification
            </p>
          </div>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={analytics.professionalDistribution}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={76}
                  paddingAngle={2}
                >
                  {analytics.professionalDistribution.map((entry, idx) => (
                    <Cell key={entry.name} fill={DONUT_COLORS[idx % DONUT_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            {analytics.professionalDistribution.map((item, idx) => (
              <div key={item.name} className="flex items-center justify-between gap-2 min-w-0">
                <span className="flex items-center gap-1.5 truncate text-slate-600">
                  <span
                    className="h-2 w-2 rounded-xs shrink-0"
                    style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                  />
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {item.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2 Charts: Lead Sources + Industry Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Lead Sources</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Unique business profiles identified by Channeliam content format
            </p>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.leadSources} margin={{ top: 6, right: 10, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="source"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="leads" name="Unique Business Leads" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={38} />
                <Bar dataKey="comments" name="Total Comments" fill="#CBD5E1" radius={[4, 4, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Industry Distribution</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Identified audience professionals segmented by sector
            </p>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.industryDistribution}
                layout="vertical"
                margin={{ top: 0, right: 16, left: 20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="industry"
                  width={95}
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Profiles" fill="#1E3A8A" radius={[0, 4, 4, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 3: Recent High Priority Leads + Recent Intelligence Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Recent High Priority Leads</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Priority A executives identified across Channeliam content
              </p>
            </div>
            <Link
              to="/leads"
              className="text-xs font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 whitespace-nowrap"
            >
              All Qualified Leads
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-3">Designation</th>
                  <th className="py-2.5 px-3">Company</th>
                  <th className="py-2.5 px-3">Industry</th>
                  <th className="py-2.5 px-3">Source</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-4">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {highPriorityLeads.map(({ lead, profile }) => {
                  if (!profile) return null;
                  return (
                    <tr key={lead.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <Link
                          to={`/profiles/${profile.id}`}
                          className="flex items-center gap-2.5 group"
                        >
                          <Avatar name={profile.fullName} src={profile.avatar} size="xs" />
                          <span className="font-medium text-slate-900 group-hover:text-blue-700 whitespace-nowrap">
                            {profile.fullName}
                          </span>
                        </Link>
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                        {profile.designation}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {profile.companyId ? (
                          <Link
                            to={`/companies/${profile.companyId}`}
                            className="text-slate-700 hover:text-blue-700 hover:underline"
                          >
                            {profile.companyName}
                          </Link>
                        ) : (
                          <span className="text-slate-600">{profile.companyName}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                        {profile.industry}
                      </td>
                      <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                        {profile.platforms.join(' · ')}
                      </td>
                      <td className="py-3 px-3">
                        <PriorityLabel priority={lead.priority} />
                      </td>
                      <td className="py-3 px-4">
                        <VerificationLabel status={profile.verificationStatus} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Recent Intelligence Activity</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Latest classifications, verification events &amp; pipeline activity
            </p>
          </div>
          <div className="divide-y divide-slate-100 flex-1">
            {recentActivity.map((item) => (
              <Link
                key={item.id}
                to={item.route}
                className="block px-5 py-3.5 hover:bg-slate-50/80 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-medium text-slate-900">{item.title}</span>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {item.time}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  {item.detail}
                </p>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
