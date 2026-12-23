// Lets the project's TypeScript check read the Edge Functions. Not used by Deno.
declare const Deno: { env: { get(name: string): string | undefined } };
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void };
declare module 'npm:@supabase/server@1.10.0' {
  export function withSupabase(
    options: { auth: string | string[] },
    handler: (req: Request, ctx: any) => Promise<Response>,
  ): (req: Request) => Promise<Response>;
}
