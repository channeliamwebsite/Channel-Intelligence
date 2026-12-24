import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpDown, Download, RotateCcw, Search } from 'lucide-react';
import {
  Industry,
  Platform,
  ProfessionalCategory,
  VerificationStatus,
} from '../types';
import { personProfileService } from '../services';
import { ProfileSortField } from '../services/profileService';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { actions, useActionRunner } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import { VerificationLabel } from '../components/common/StatusText';
import { ScoreCell } from '../components/common/ScoreMetric';
import { EmptyState, PaginationBar } from '../components/common/TablePrimitives';
import { useToast } from '../components/common/ToastProvider';
import { EXPORT_NOTE, exportToCsv, verificationStatusLabel } from '../utils/formatters';

const CATEGORIES: ProfessionalCategory[] = [
  'CEO',
  'Managing Director',
  'Founder',
  'Co-founder',
  'Entrepreneur',
  'Business Owner',
  'Investor',
  'Chairman',
  'Director',
  'CTO',
  'CFO',
  'COO',
  'CXO',
  'Vice President',
  'General Manager',
  'Senior Executive',
  'Consultant',
  'Industry Expert',
  'Other',
  'Unknown',
];

const INDUSTRIES: Industry[] = [
  'Technology',
  'Finance',
  'Healthcare',
  'Education',
  'Manufacturing',
  'Media',
  'Retail',
  'Energy & Logistics',
  'Real Estate',
  'Other',
  'Unknown',
];

export const Profiles: React.FC = () => {
  const version = useRepositoryVersion();
  const { notify } = useToast();
  const { run: runExport } = useActionRunner();

  const [search, setSearch] = useState('');
  const [designation, setDesignation] = useState<ProfessionalCategory | 'All'>('All');
  const [company, setCompany] = useState('');
  const [industry, setIndustry] = useState<Industry | 'All'>('All');
  const [location, setLocation] = useState('');
  const [platform, setPlatform] = useState<Platform | 'All'>('All');
  const [minProf, setMinProf] = useState<number>(0);
  const [minOpp, setMinOpp] = useState<number>(0);
  const [minConf, setMinConf] = useState<number>(0);
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatus | 'All'>('All');

  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [sortField, setSortField] = useState<ProfileSortField>('opportunityScore');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  const metrics = useMemo(() => {
    void version;
    return personProfileService.getMetrics();
  }, [version]);

  const result = useMemo(() => {
    void version;
    return personProfileService.query(
      {
        search,
        designation,
        company,
        industry,
        location,
        platform,
        minProfessionalScore: minProf,
        minOpportunityScore: minOpp,
        minEvidenceConfidence: minConf,
        verificationStatus,
      },
      { page, pageSize },
      { field: sortField, direction: sortDirection },
    );
  }, [
    version,
    search,
    designation,
    company,
    industry,
    location,
    platform,
    minProf,
    minOpp,
    minConf,
    verificationStatus,
    page,
    sortField,
    sortDirection,
  ]);

  const resetFilters = () => {
    setSearch('');
    setDesignation('All');
    setCompany('');
    setIndustry('All');
    setLocation('');
    setPlatform('All');
    setMinProf(0);
    setMinOpp(0);
    setMinConf(0);
    setVerificationStatus('All');
    setPage(1);
  };

  const toggleSort = (field: ProfileSortField) => {
    if (sortField === field) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
    setPage(1);
  };

  const handleExport = async () => {
    const all = personProfileService.query(
      {
        search,
        designation,
        company,
        industry,
        location,
        platform,
        minProfessionalScore: minProf,
        minOpportunityScore: minOpp,
        minEvidenceConfidence: minConf,
        verificationStatus,
      },
      { page: 1, pageSize: 200 },
      { field: sortField, direction: sortDirection },
    );

    const rows = all.items.map((p) => ({
      id: p.id,
      fullName: p.fullName,
      designation: p.designation,
      category: p.professionalCategory,
      company: p.companyName,
      industry: p.industry,
      location: p.location,
      platforms: p.platforms.join(' | '),
      professionalScore: p.professionalScore,
      opportunityScore: p.opportunityScore,
      evidenceConfidence: p.evidenceConfidence,
      verificationStatus: verificationStatusLabel(p.verificationStatus),
      totalComments: p.totalComments,
    }));

    // Live mode: the export is recorded in the audit log before the file is produced.
    const logged = await runExport('Export not recorded', () =>
      actions.logExport('person_profiles', rows.length).then(() => true),
    );
    if (!logged) return;
    exportToCsv(
      'channeliam-profile-intelligence.csv',
      [
        { key: 'id', label: 'Profile ID' },
        { key: 'fullName', label: 'Full Name' },
        { key: 'designation', label: 'Designation' },
        { key: 'category', label: 'Classification' },
        { key: 'company', label: 'Company' },
        { key: 'industry', label: 'Industry' },
        { key: 'location', label: 'Location' },
        { key: 'platforms', label: 'Platforms' },
        { key: 'professionalScore', label: 'Professional Score' },
        { key: 'opportunityScore', label: 'Opportunity Score' },
        { key: 'evidenceConfidence', label: 'Evidence Confidence (%)' },
        { key: 'verificationStatus', label: 'Verification Status' },
        { key: 'totalComments', label: 'Comments' },
      ],
      rows,
    );
    notify('Profiles exported', `Downloaded ${rows.length} consolidated professional profiles.${EXPORT_NOTE}`, 'success');
  };

  const metricCards = [
    { label: 'Total Profiles', value: metrics.totalProfiles },
    { label: 'CEOs / MDs', value: metrics.ceosAndMds },
    { label: 'Founders', value: metrics.founders },
    { label: 'Investors', value: metrics.investors },
    { label: 'Senior Professionals', value: metrics.seniorProfessionals },
    { label: 'Awaiting Verification', value: metrics.awaitingVerification, highlight: true },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Profile Intelligence
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Consolidated executive &amp; audience identities scored independently on Professional Seniority, Commercial Opportunity, and Evidence Confidence.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetFilters}
            className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Filters
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="h-9 px-3.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* 6 Top Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {metricCards.map((m) => (
          <div key={m.label} className="bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="text-[11px] font-medium text-slate-500">{m.label}</div>
            <div
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                m.highlight ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {m.value}
            </div>
          </div>
        ))}
      </div>

      {/* Search & 9 Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, username, designation..."
              className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
            />
          </div>
          <input
            type="text"
            value={company}
            onChange={(e) => {
              setCompany(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by company name..."
            className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
          />
          <input
            type="text"
            value={location}
            onChange={(e) => {
              setLocation(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by location (e.g. Dubai, Kochi, Mumbai)..."
            className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          <select
            aria-label="Filter by professional designation"
            value={designation}
            onChange={(e) => {
              setDesignation(e.target.value as ProfessionalCategory | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Designation: All</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by industry"
            value={industry}
            onChange={(e) => {
              setIndustry(e.target.value as Industry | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Industry: All</option>
            {INDUSTRIES.map((ind) => (
              <option key={ind} value={ind}>
                {ind}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by platform"
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value as Platform | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Platform: All</option>
            <option value="YouTube">YouTube</option>
            <option value="Instagram">Instagram</option>
            <option value="Facebook">Facebook</option>
            <option value="Meta Ads">Meta Ads</option>
          </select>

          <select
            aria-label="Filter by verification status"
            value={verificationStatus}
            onChange={(e) => {
              setVerificationStatus(e.target.value as VerificationStatus | 'All');
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="All">Verification: All</option>
            <option value="human_verified">Human Verified</option>
            <option value="awaiting_review">Awaiting Review</option>
            <option value="unverified">AI Unverified</option>
            <option value="uncertain">Uncertain</option>
            <option value="rejected">Rejected</option>
          </select>

          <select
            aria-label="Filter by minimum professional score"
            value={minProf}
            onChange={(e) => {
              setMinProf(Number(e.target.value));
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value={0}>Prof. Score: Any</option>
            <option value={60}>Prof. Score ≥ 60</option>
            <option value={80}>Prof. Score ≥ 80</option>
            <option value={90}>Prof. Score ≥ 90</option>
          </select>

          <select
            aria-label="Filter by minimum opportunity score"
            value={minOpp}
            onChange={(e) => {
              setMinOpp(Number(e.target.value));
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value={0}>Opp. Score: Any</option>
            <option value={60}>Opp. Score ≥ 60</option>
            <option value={75}>Opp. Score ≥ 75</option>
            <option value={85}>Opp. Score ≥ 85</option>
          </select>

          <select
            aria-label="Filter by minimum evidence confidence"
            value={minConf}
            onChange={(e) => {
              setMinConf(Number(e.target.value));
              setPage(1);
            }}
            className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value={0}>Confidence: Any</option>
            <option value={65}>Confidence ≥ 65%</option>
            <option value={80}>Confidence ≥ 80%</option>
            <option value={90}>Confidence ≥ 90%</option>
          </select>
        </div>
      </div>

      {/* Profile Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {result.items.length === 0 ? (
          <EmptyState
            title="No profiles match these criteria"
            description="Broaden your score thresholds or reset active designation, industry, and location filters."
            actionLabel="Reset Filters"
            onAction={resetFilters}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSort('fullName')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Profile
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">Designation</th>
                    <th className="py-2.5 px-3">Company</th>
                    <th className="py-2.5 px-3">Industry</th>
                    <th className="py-2.5 px-3">Location</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('professionalScore')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                      >
                        Prof. Score
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('opportunityScore')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                      >
                        Opp. Score
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('evidenceConfidence')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                      >
                        Confidence
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">Verification Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {result.items.map((profile) => (
                    <tr key={profile.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <Link
                          to={`/profiles/${profile.id}`}
                          className="flex items-center gap-2.5 group"
                        >
                          <Avatar name={profile.fullName} src={profile.avatar} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 group-hover:text-blue-700 whitespace-nowrap">
                              {profile.fullName}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {profile.platforms.join(' · ')}
                            </div>
                          </div>
                        </Link>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-slate-800">{profile.designation}</div>
                        <div className="text-[11px] text-slate-400">
                          {profile.professionalCategory}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {profile.companyId ? (
                          <Link
                            to={`/companies/${profile.companyId}`}
                            className="text-slate-800 hover:text-blue-700 hover:underline"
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
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                        {profile.location}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <ScoreCell value={profile.professionalScore} tone="professional" />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <ScoreCell value={profile.opportunityScore} tone="opportunity" />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <ScoreCell
                          value={profile.evidenceConfidence}
                          suffix="%"
                          tone="confidence"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <VerificationLabel status={profile.verificationStatus} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Link
                          to={`/profiles/${profile.id}`}
                          className="inline-flex items-center px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap"
                        >
                          View Profile
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={result.page}
              totalPages={result.totalPages}
              totalItems={result.total}
              pageSize={result.pageSize}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
};
