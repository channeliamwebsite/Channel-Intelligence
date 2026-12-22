import React, { lazy, Suspense } from 'react';
import { dataSource, dataSourceError } from '../lib/runtimeConfig';
import { PageLoader } from '../components/common/RouteBoundary';
import { EmptyState } from '../components/common/TablePrimitives';

// Loaded only in live mode, so demo builds never download the Supabase client.
const LiveDataProvider = lazy(() => import('./LiveDataProvider'));

/**
 * Chooses where page data comes from (VITE_DATA_SOURCE):
 *   demo (default) – the in-browser demo store, unchanged.
 *   supabase       – the signed-in user's active workspace, loaded from the database.
 * A missing or misspelled setting shows a configuration error, never demo data.
 */
export const DataGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (dataSourceError) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg" role="alert">
        <EmptyState title="Data source is not configured" description={dataSourceError} />
      </div>
    );
  }
  if (dataSource === 'demo') return <>{children}</>;
  return (
    <Suspense fallback={<PageLoader />}>
      <LiveDataProvider>{children}</LiveDataProvider>
    </Suspense>
  );
};
