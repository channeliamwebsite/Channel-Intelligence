import React from 'react';

interface ScoreCellProps {
  /** null = not scored yet */
  value: number | null;
  suffix?: string;
  tone?: 'professional' | 'opportunity' | 'confidence';
}

export const ScoreCell: React.FC<ScoreCellProps> = ({
  value,
  suffix = '',
  tone = 'professional',
}) => {
  if (value === null) return <span className="text-xs text-slate-400">—</span>;
  const barColor =
    tone === 'opportunity'
      ? value >= 80
        ? 'bg-blue-600'
        : value >= 60
          ? 'bg-blue-400'
          : 'bg-slate-300'
      : tone === 'confidence'
        ? value >= 85
          ? 'bg-emerald-600'
          : value >= 65
            ? 'bg-amber-500'
            : 'bg-slate-400'
        : value >= 80
          ? 'bg-slate-800'
          : value >= 60
            ? 'bg-slate-500'
            : 'bg-slate-300';

  return (
    <div className="flex items-center gap-2 justify-end tabular-nums">
      <div className="w-12 h-1.5 bg-slate-100 rounded-full overflow-hidden hidden sm:block">
        <div
          className={`h-full rounded-full ${barColor}`}
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        />
      </div>
      <span className="font-mono text-xs font-medium text-slate-900 w-9 text-right">
        {value}
        {suffix}
      </span>
    </div>
  );
};

interface ThreeScoreStripProps {
  professionalScore: number;
  opportunityScore: number;
  evidenceConfidence: number;
}

export const ThreeScoreStrip: React.FC<ThreeScoreStripProps> = ({
  professionalScore,
  opportunityScore,
  evidenceConfidence,
}) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200 pt-4">
      <div>
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-medium text-slate-500">Professional Score</span>
          <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {professionalScore}
            <span className="text-xs font-normal text-slate-400">/100</span>
          </span>
        </div>
        <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-slate-800 rounded-full"
            style={{ width: `${professionalScore}%` }}
          />
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Seniority & executive relevance</p>
      </div>

      <div>
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-medium text-slate-500">Opportunity Score</span>
          <span className="font-mono text-lg font-semibold text-blue-700 tabular-nums">
            {opportunityScore}
            <span className="text-xs font-normal text-slate-400">/100</span>
          </span>
        </div>
        <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 rounded-full"
            style={{ width: `${opportunityScore}%` }}
          />
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Channeliam commercial & editorial fit</p>
      </div>

      <div>
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-medium text-slate-500">Evidence Confidence</span>
          <span className="font-mono text-lg font-semibold text-emerald-700 tabular-nums">
            {evidenceConfidence}%
          </span>
        </div>
        <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full ${
              evidenceConfidence >= 85
                ? 'bg-emerald-600'
                : evidenceConfidence >= 65
                  ? 'bg-amber-500'
                  : 'bg-slate-400'
            }`}
            style={{ width: `${evidenceConfidence}%` }}
          />
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Reliability of supporting evidence</p>
      </div>
    </div>
  );
};
