import React, { Suspense } from 'react';
import { EmptyState, TableSkeleton } from './TablePrimitives';

/** Shown while a lazily-loaded page chunk is downloading. */
export const PageLoader: React.FC = () => (
  <div
    className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    role="status"
    aria-live="polite"
    aria-label="Loading page"
  >
    <TableSkeleton rows={6} />
  </div>
);

interface RouteErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render errors and failed chunk loads for a single page so the
 * application shell (navigation, search, notifications) stays usable.
 */
class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Replace with the production error-reporting service when it is chosen.
    console.error('Page failed to render', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="bg-white border border-slate-200 rounded-lg" role="alert">
          <EmptyState
            title="This page could not be loaded"
            description="Something went wrong while loading this view. Reload to try again; your workspace data is unaffected."
            actionLabel="Reload page"
            onAction={() => window.location.reload()}
          />
        </div>
      );
    }
    return this.props.children;
  }
}

/** Error boundary + Suspense wrapper for routed page content. */
export const RouteBoundary: React.FC<{ children: React.ReactNode; resetKey: string }> = ({
  children,
  resetKey,
}) => (
  // Keying by route resets a previous page's error when the user navigates away.
  <RouteErrorBoundary key={resetKey}>
    <Suspense fallback={<PageLoader />}>{children}</Suspense>
  </RouteErrorBoundary>
);
