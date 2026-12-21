#!/usr/bin/env node
// D4 parity check: every database enum that mirrors a frontend TypeScript union
// must have exactly the same labels in the same order.
//
// Usage: node supabase/scripts/check-enum-parity.mjs [psql-connection-url]
// Default connection: the local Supabase stack (postgres on 127.0.0.1:54322).
// Reads only; prints mismatches and exits 1 if any.

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dbUrl = process.argv[2] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const psql = process.env.PSQL ?? 'psql';

const read = (f) => readFileSync(join(root, 'src', 'types', f), 'utf8');
const labels = (body) => [...body.matchAll(/'([^']*)'/g)].map((m) => m[1]);

function exported(file, typeName) {
  const m = read(file).match(new RegExp(`export type ${typeName} =([^;]+);`));
  if (!m) throw new Error(`${typeName} not found in ${file}`);
  return labels(m[1]);
}
function inline(file, field) {
  const m = read(file).match(new RegExp(`\\b${field}\\??:\\s*((?:'[^']*'\\s*\\|?\\s*)+);`));
  if (!m) throw new Error(`${field} not found in ${file}`);
  return labels(m[1]);
}

// enum name -> labels expected from the frontend.
const expected = {
  platform: exported('common.ts', 'Platform'),
  industry: exported('common.ts', 'Industry'),
  verification_status: exported('common.ts', 'VerificationStatus'),
  integration_status: exported('common.ts', 'IntegrationStatus'),
  comment_category: exported('comment.ts', 'CommentCategory'),
  sentiment: exported('comment.ts', 'Sentiment'),
  intent_level: exported('comment.ts', 'BusinessIntentLevel'),
  content_source_type: exported('comment.ts', 'ContentSourceType'),
  collection_status: inline('comment.ts', 'collectionStatus'),
  interaction_type: inline('comment.ts', 'interactionType'),
  identity_match_status: exported('identity.ts', 'IdentityMatchStatus'),
  professional_category: exported('profile.ts', 'ProfessionalCategory'),
  evidence_source_type: exported('profile.ts', 'EvidenceSourceType'),
  evidence_origin: exported('profile.ts', 'EvidenceOrigin'),
  lead_priority: exported('lead.ts', 'LeadPriority'),
  lead_status: exported('lead.ts', 'LeadStatus'),
  crm_sync_status: exported('lead.ts', 'CRMSyncStatus'),
  research_job_status: exported('lead.ts', 'ResearchJobStatus'),
  pipeline_stage: exported('lead.ts', 'PipelineStage'),
  verification_action: inline('lead.ts', 'action'),
  notification_category: inline('lead.ts', 'category'),
  // D5: the database adds 'Pending Classification' first; the frontend type gains it
  // when the Supabase services land. Until then compare without it.
  processing_status: exported('comment.ts', 'ProcessingStatus'),
};
const dbOnlyLabels = { processing_status: ['Pending Classification'] };

const sql = `select t.typname, string_agg(e.enumlabel, E'\\x1f' order by e.enumsortorder)
  from pg_type t join pg_enum e on e.enumtypid = t.oid
  join pg_namespace n on n.oid = t.typnamespace and n.nspname = 'public'
  group by t.typname`;
const out = execFileSync(psql, [dbUrl, '-X', '-A', '-t', '-F', '\x1e', '-c', sql], { encoding: 'utf8' });
const actual = Object.fromEntries(
  out.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const [name, list] = line.split('\x1e');
    return [name, list.split('\x1f')];
  }),
);

let failures = 0;
for (const [name, want] of Object.entries(expected)) {
  const got = (actual[name] ?? []).filter((l) => !(dbOnlyLabels[name] ?? []).includes(l));
  const ok = got.length === want.length && got.every((l, i) => l === want[i]);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${want.length} labels)`);
  if (!ok) {
    failures++;
    console.log(`     frontend: ${JSON.stringify(want)}\n     database: ${JSON.stringify(actual[name] ?? null)}`);
  }
}
console.log(failures ? `\n${failures} enum(s) differ from the frontend types` : '\nAll mirrored enums match the frontend types.');
process.exit(failures ? 1 : 0);
