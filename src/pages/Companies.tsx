import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, ExternalLink, MapPin, Search, Users } from 'lucide-react';
import { Industry } from '../types';
import { companyService } from '../services';
import { useRepositoryVersion } from '../hooks/useDemoStore';
import { isLive } from '../services/actions';
import { Avatar } from '../components/common/Avatar';
import { EmptyState } from '../components/common/TablePrimitives';
import { toSafeExternalUrl } from '../utils/url';

const INDUSTRIES: Array<Industry | 'All'> = [
  'All',
  'Technology',
  'Finance',
  'Healthcare',
  'Education',
  'Manufacturing',
  'Media',
  'Retail',
  'Energy & Logistics',
  'Real Estate',
];

export const Companies: React.FC = () => {
  const version = useRepositoryVersion();
  const [search, setSearch] = useState('');
  const [industry, setIndustry] = useState<Industry | 'All'>('All');

  const companies = useMemo(() => {
    void version;
    return companyService.listAll({ search, industry });
  }, [search, industry, version]);

  const totalAssociatedPros = companies.reduce(
    (sum, c) => sum + c.associatedProfiles.length,
    0,
  );
  const totalInteractions = companies.reduce((sum, c) => sum + c.totalInteractions, 0);
  const highRelevanceCount = companies.filter((c) => c.businessRelevance === 'High').length;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">
          Company Intelligence
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          Account-level directory aggregating multiple associated executives, leadership evidence, and cross-platform audience interactions.
        </p>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Tracked Companies</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {companies.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">{isLive ? 'Organizations in this workspace' : 'India & MENA demo organizations'}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Associated Professionals</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {totalAssociatedPros}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Multiple executives mapped per company</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Combined Interactions</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {totalInteractions}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Comments &amp; replies across all accounts</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">High Business Relevance</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {highRelevanceCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Priority sponsorship &amp; editorial accounts</div>
        </div>
      </div>

      {/* Search & Industry Filter */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company name, industry, location, or description..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
          />
        </div>
        <select
          aria-label="Filter companies by industry"
          value={industry}
          onChange={(e) => setIndustry(e.target.value as Industry | 'All')}
          className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
        >
          {INDUSTRIES.map((ind) => (
            <option key={ind} value={ind}>
              {ind === 'All' ? 'Industry: All' : ind}
            </option>
          ))}
        </select>
      </div>

      {/* Companies Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {companies.length === 0 ? (
          <EmptyState
            title="No companies match your search"
            description="Try clearing the industry filter or searching for a different company or region."
            actionLabel="Reset Search"
            onAction={() => {
              setSearch('');
              setIndustry('All');
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-3">Industry</th>
                  <th className="py-2.5 px-3">Location</th>
                  <th className="py-2.5 px-3 text-right">Professionals</th>
                  <th className="py-2.5 px-3 text-right">Interactions</th>
                  <th className="py-2.5 px-3">Business Relevance</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {companies.map((comp) => (
                  <tr key={comp.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-start gap-3">
                        <Avatar name={comp.name} size="sm" square />
                        <div className="min-w-0">
                          <Link
                            to={`/companies/${comp.id}`}
                            className="font-semibold text-slate-900 hover:text-blue-700 hover:underline block"
                          >
                            {comp.name}
                          </Link>
                          <a
                            href={toSafeExternalUrl(comp.website)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-slate-500 hover:text-blue-600 inline-flex items-center gap-1 mt-0.5"
                          >
                            {comp.website.replace(/^https?:\/\//, '')}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-slate-700 whitespace-nowrap">
                      {comp.industry}
                    </td>
                    <td className="py-3.5 px-3 text-slate-600 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        {comp.location}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      <span className="inline-flex items-center gap-1 justify-end">
                        <Users className="h-3.5 w-3.5 text-slate-400" />
                        {comp.associatedProfiles.length}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                      {comp.totalInteractions}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          comp.businessRelevance === 'High'
                            ? 'text-blue-700'
                            : comp.businessRelevance === 'Medium'
                              ? 'text-slate-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {comp.businessRelevance} Relevance
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <Link
                        to={`/companies/${comp.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap"
                      >
                        <Building2 className="h-3.5 w-3.5" />
                        Open Account
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
