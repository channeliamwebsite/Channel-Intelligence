import React from 'react';
import { Link } from 'react-router-dom';

const LINK = 'text-slate-600 underline hover:text-slate-900';

/** YouTube requires these links wherever its API data is used. */
export const LegalLinks: React.FC<{ prefix: string }> = ({ prefix }) => (
  <p className="text-[11px] text-slate-500">
    {prefix}{' '}
    <Link to="/privacy" className={LINK}>Privacy Policy</Link>{' '}and the{' '}
    <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer" className={LINK}>YouTube Terms of Service</a>.
  </p>
);
