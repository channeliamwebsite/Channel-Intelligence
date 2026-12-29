/**
 * Everything Meta sends to us: the address check, comment events, and the requests
 * "remove app" and "delete my data". Nothing is read before its signature is verified.
 */
import type { Rpc } from './jobs.ts';
import { hex, hmac, sha256, time } from './meta.ts';

const MAX_BYTES = 1_000_000;
const text = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' } });

/** Compares without giving away, through timing, how much matched. */
function same(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ (b[i] ?? 0);
  return diff === 0;
}
const bytes = (s: string) => new TextEncoder().encode(s);

export async function validSignature(secret: string, raw: Uint8Array, header: string | null): Promise<boolean> {
  return same(bytes(`sha256=${hex(await hmac(secret, raw))}`), bytes(header ?? ''));
}

const decode = (part: string) => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** The user ID in Meta's signed request, or null when the signature is not Meta's. */
export async function readSignedRequest(secret: string, value: string): Promise<string | null> {
  const [signature, payload, extra] = value.split('.');
  if (!signature || !payload || extra !== undefined) return null;
  try {
    if (!same(decode(signature), await hmac(secret, payload))) return null;
    const data = JSON.parse(new TextDecoder().decode(decode(payload)));
    return data.algorithm === 'HMAC-SHA256' && /^\d{1,40}$/.test(String(data.user_id)) ? String(data.user_id) : null;
  } catch {
    return null;
  }
}

export interface MetaEvent {
  hash: string; provider: 'facebook' | 'instagram'; action: 'add' | 'remove'; account_id: string; post_id: string; comment_id: string;
  parent_id?: string | null; author_id?: string | null; text?: string; published_at?: string | null;
}

const ID = /^\d{1,40}(_\d{1,40})?$/;
const idOf = (v: unknown): string | null => ((typeof v === 'string' || typeof v === 'number') && ID.test(String(v)) ? String(v) : null);

/** Keeps comment events only, and of those only what is needed. Names are dropped here. */
export async function readEvents(body: any): Promise<MetaEvent[]> {
  const provider = body?.object === 'page' ? 'facebook' : body?.object === 'instagram' ? 'instagram' : null;
  if (!provider || !Array.isArray(body.entry)) return [];
  const events: MetaEvent[] = [];
  for (const entry of body.entry) {
    const account = idOf(entry?.id);
    if (!account || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const v = change?.value;
      const facebook = provider === 'facebook';
      if (!v || change.field !== (facebook ? 'feed' : 'comments') || (facebook && v.item !== 'comment')) continue;
      const comment = idOf(v.comment_id ?? (facebook ? null : v.id));
      const post = idOf(facebook ? v.post_id : v.media?.id);
      const action = !facebook || ['add', 'edit', 'edited'].includes(v.verb) ? 'add' : v.verb === 'remove' ? 'remove' : null;
      if (!comment || !post || !action) continue;
      const base = { hash: await sha256(JSON.stringify([provider, account, change])), provider, action, account_id: account, post_id: post, comment_id: comment } as const;
      if (action === 'remove') { events.push(base); continue; }
      const parent = idOf(v.parent_id);
      const body = facebook ? v.message : v.text;
      events.push({
        ...base, parent_id: parent === post ? null : parent,   // Facebook names the post as parent of a first-level comment
        author_id: idOf(v.from?.id), text: typeof body === 'string' ? body : '', published_at: time(facebook ? v.created_time : entry.time),
      });
    }
  }
  return events;
}

export interface WebhookOptions { appSecret: () => string; verifyToken: () => string; statusUrl: () => string; admin: Rpc }

export async function handleWebhook(req: Request, o: WebhookOptions): Promise<Response> {
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const challenge = q.get('hub.challenge') ?? '';
    const ok = q.get('hub.mode') === 'subscribe' && same(bytes(o.verifyToken()), bytes(q.get('hub.verify_token') ?? '')) && /^[A-Za-z0-9_-]{1,100}$/.test(challenge);
    return ok ? text(challenge) : text('Forbidden', 403);
  }
  if (req.method !== 'POST') return text('Method not allowed', 405);
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return text('Too large', 413);
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.length > MAX_BYTES) return text('Too large', 413);

  if ((req.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')) {
    const user = await readSignedRequest(o.appSecret(), new URLSearchParams(new TextDecoder().decode(raw)).get('signed_request') ?? '');
    if (!user) return text('Forbidden', 403);
    try {
      await o.admin('forget_meta_user', { p_meta_user: user });
    } catch (error) {
      console.error('deletion request failed', error instanceof Error ? error.name : 'unknown');
      return text('Please send this again', 500);
    }
    // The deletion is finished at this point. The code lets the person refer to their request.
    const code = crypto.randomUUID().replaceAll('-', '');
    return Response.json({ url: `${o.statusUrl()}?deletion=${code}`, confirmation_code: code });
  }

  if (!(await validSignature(o.appSecret(), raw, req.headers.get('x-hub-signature-256')))) return text('Forbidden', 403);
  let events: MetaEvent[];
  try {
    events = await readEvents(JSON.parse(new TextDecoder().decode(raw)));
  } catch {
    return text('ignored');   // signed but unreadable: sending it again would not help
  }
  if (events.length > 0) {
    try {
      await o.admin('process_meta_events', { p_events: events });
    } catch (error) {
      // Nothing was stored. Meta sends the event again for up to 36 hours.
      console.error('webhook not processed', events.length, (error as { code?: string })?.code ?? 'unknown');
      return text('Please send this again', 500);
    }
  }
  return text('ok');
}
