import React, { lazy, Suspense } from 'react';
import { dataSource } from '../lib/runtimeConfig';
import { PageLoader } from '../components/common/RouteBoundary';

// Loaded only in live mode, so demo builds never download the Supabase client.
const LiveDataProvider = lazy(() => import('./LiveDataProvider'));

/**
 * Chooses where page data comes from (VITE_DATA_SOURCE):
 *   demo (default) – the in-browser demo store, unchanged.
 *   supabase       – the signed-in user's active workspace, loaded from the database.
 */
export const DataGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (dataSource === 'demo') return <>{children}</>;
  return (
    <Suspense fallback={<PageLoader />}>
      <LiveDataProvider>{children}</LiveDataProvider>
    </Suspense>
  );
};
