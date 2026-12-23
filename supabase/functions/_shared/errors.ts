/** A failure with a code the app acts on and a message a person can read. Never holds a key, URL or response body. */
export class ApiError extends Error {
  readonly code: string;
  readonly transient: boolean;
  constructor(code: string, message: string, transient = false) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.transient = transient;
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `attempt` up to three times when the failure is temporary (waits 1 s, then 4 s). */
export async function withRetry<T>(attempt: () => Promise<T>, wait: (ms: number) => Promise<void> = sleep): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof ApiError) || !error.transient || n >= 2) throw error;
      await wait(n === 0 ? 1000 : 4000);
    }
  }
}

/** Removes only what PostgreSQL cannot store: NUL and broken surrogate pairs. */
export const storable = (text: string): string =>
  text.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
