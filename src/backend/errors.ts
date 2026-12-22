/**
 * Turns Supabase / PostgREST / PostgreSQL errors into short messages people can
 * act on. The database is the security boundary: these messages only explain a
 * refusal, they never decide one.
 */
export type AppErrorKind =
  | 'auth'        // session missing or expired
  | 'permission'  // role, MFA or row-level security refused the action
  | 'notFound'    // missing row, or a row in another workspace (same message on purpose)
  | 'rule'        // a business rule or constraint refused the change
  | 'duplicate'
  | 'limit'
  | 'state'       // the record is not in a state that allows the action
  | 'invalid'
  | 'network'
  | 'unknown';

export class AppError extends Error {
  constructor(
    public readonly kind: AppErrorKind,
    message: string,
    public readonly hint?: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

interface PgLikeError {
  code?: string;
  message?: string;
  hint?: string | null;
  details?: string | null;
  status?: number;
  name?: string;
}

const AUTH_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303', '401', 'invalid_jwt', 'session_not_found']);

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const e = (error ?? {}) as PgLikeError;
  const code = e.code ?? (e.status ? String(e.status) : undefined);
  const raw = e.message ?? (error instanceof Error ? error.message : 'Something went wrong.');
  const hint = e.hint ?? undefined;

  if ((code && AUTH_CODES.has(code)) || /jwt (expired|malformed)|invalid jwt|not authenticated/i.test(raw)) {
    return new AppError('auth', 'Your session has expired. Please sign in again.', undefined, code);
  }
  if (error instanceof TypeError && /fetch|network/i.test(raw)) {
    return new AppError('network', 'Could not reach the server. Check your connection and try again.', undefined, code);
  }
  switch (code) {
    case '42501':
      // Database messages for 42501 are written for people ("Your role cannot …",
      // "Analysts cannot verify evidence they supplied"); RLS denials are generic.
      return new AppError(
        'permission',
        /row-level security|permission denied/i.test(raw)
          ? 'You do not have permission to view this data or make this change.'
          : raw,
        hint,
        code,
      );
    case 'P0002':
    case 'PGRST116':
      return new AppError('notFound', 'This record was not found. It may have been removed.', undefined, code);
    case '23514':
      return new AppError('rule', /violates check constraint/i.test(raw) ? 'This change is not allowed by a workspace rule.' : raw, hint, code);
    case '23505':
      return new AppError('duplicate', /duplicate key/i.test(raw) ? 'A matching record already exists.' : raw, hint, code);
    case '23503':
      return new AppError('invalid', 'This change refers to a record that does not exist in your workspace.', undefined, code);
    case '54000':
      return new AppError('limit', raw, hint, code);
    case '55000':
      return new AppError('state', raw, hint, code);
    case '22023':
    case '22001':
    case '22P02':
      return new AppError('invalid', raw, hint, code);
    default:
      return new AppError('unknown', raw || 'Something went wrong.', hint, code);
  }
}

export function isAuthError(error: unknown): boolean {
  return toAppError(error).kind === 'auth';
}
