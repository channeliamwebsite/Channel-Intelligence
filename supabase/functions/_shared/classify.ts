/** One slice of a classification job. Comments wait in the database; nothing here changes their text. */
import { ApiError } from './errors.ts';
import { PROMPT_VERSION, type BatchResult, type CommentInput, type GeminiClient } from './gemini.ts';
import { DEFAULT_LIMITS, type Rpc, type Run, type SliceLimits, type SliceResult } from './jobs.ts';
import { stopAfterError } from './sync.ts';

const BATCH = 10;
/** The answer was unusable for these comments, but Gemini itself works. */
const ABOUT_THE_COMMENT = new Set(['blocked', 'invalid_output']);

export async function runClassifySlice(rpc: Rpc, gemini: GeminiClient, run: Run, limits: SliceLimits = DEFAULT_LIMITS): Promise<SliceResult> {
  const job = { p_run: run.id, p_lease: run.lease };
  const deadline = Date.now() + limits.budgetMs;
  const finish = async (code: string, error: string | null): Promise<SliceResult> => {
    await rpc('finish_ingestion_run', { ...job, p_code: code, p_error: error, p_units: 0 });
    return 'done';
  };
  const outOfTime = () => Date.now() > deadline || gemini.calls >= limits.maxCalls;

  try {
    for (;;) {
      if (outOfTime()) {
        await rpc('release_ingestion_run', job);
        return 'continue';
      }
      const claim = await rpc<{ comments: CommentInput[]; reason: string | null }>('claim_comments_for_classification', { ...job, p_limit: BATCH });
      if (claim.comments.length === 0) {
        return claim.reason === 'daily_limit'
          ? await finish('daily_limit', "This workspace's daily AI limit is reached. Resume tomorrow, or ask an owner to raise the limit.")
          : await finish('completed', null);
      }

      const total: BatchResult = { results: [], failures: [], inputTokens: 0, outputTokens: 0 };
      const add = (r: BatchResult) => {
        total.results.push(...r.results);
        total.failures.push(...r.failures);
        total.inputTokens += r.inputTokens;
        total.outputTokens += r.outputTokens;
      };
      // One bad comment can make Gemini refuse a whole batch, so a refused batch is tried one by one.
      let queue: CommentInput[][] = [claim.comments];
      let stopped: ApiError | null = null;
      while (queue.length > 0 && !stopped) {
        const batch = queue[0];
        if (batch.length === 1 && claim.comments.length > 1 && outOfTime()) break;
        try {
          add(await gemini.classify(batch));
          queue = queue.slice(1);
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          if (!ABOUT_THE_COMMENT.has(error.code)) stopped = error;
          else if (batch.length > 1) queue = batch.map((c) => [c]);
          else {
            total.failures.push({ id: batch[0].id, error: error.message });
            queue = queue.slice(1);
          }
        }
      }

      if (total.results.length + total.failures.length > 0) {
        await rpc('record_comment_classifications', {
          ...job, p_model: gemini.model, p_prompt_version: PROMPT_VERSION, p_results: total.results, p_failures: total.failures,
          p_input_tokens: total.inputTokens, p_output_tokens: total.outputTokens,
        });
      }
      if (queue.length > 0) {
        // Not their fault: give them back without counting a failed attempt.
        await rpc('release_claimed_comments', { ...job, p_ids: queue.flat().map((c) => c.id) });
      }
      if (stopped) return await finish(stopped.code, stopped.message);
    }
  } catch (error) {
    return await stopAfterError(rpc, run, error);
  }
}
