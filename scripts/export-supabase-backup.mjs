import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const TABLES = [
  'accounts',
  'account_members',
  'users',
  'leads',
  'lead_groups',
  'lead_campaigns',
  'lead_activities',
  'lead_messages',
  'message_attachments',
  'outreach_replies',
  'contact_suppressions',
  'autopilot_queue_items',
  'mailbox_connections',
  'workspace_settings',
  'agent_audit_log',
  'clients',
  'jobs',
  'employees',
  'invoices',
  'email_templates',
];

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const readEnvFile = (file) => {
  if (!file || !fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    return match ? [match[1], match[2].trim().replace(/^['"]|['"]$/g, '')] : null;
  }).filter(Boolean));
};

const envFile = argValue('--env-file') || '.env.local';
const fileEnv = readEnvFile(envFile);
const prefix = argValue('--prefix') || '';
const env = { ...fileEnv, ...process.env };
const pick = (...names) => names.map((name) => env[name]).find(Boolean);
const url = pick(`${prefix}SUPABASE_URL`, 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
const serviceKey = pick(`${prefix}SUPABASE_SERVICE_ROLE_KEY`, 'SUPABASE_SERVICE_ROLE_KEY');
const output = path.resolve(argValue('--file') || `backups/supabase-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const pageSize = Number(argValue('--page-size')) || 1000;

if (!url || !serviceKey) {
  console.error('Missing Supabase URL or service-role key. Use --env-file/--prefix or environment variables.');
  process.exit(1);
}

const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const backup = {
  createdAt: new Date().toISOString(),
  supabaseHost: new URL(url).host,
  format: 'fluxone-logical-json-v1',
  tables: {},
  counts: {},
  errors: {},
};

for (const table of TABLES) {
  const rows = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await client.from(table).select('*').range(offset, offset + pageSize - 1);
    if (error) {
      backup.errors[table] = error.message;
      break;
    }
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
    offset += pageSize;
  }
  backup.tables[table] = rows;
  backup.counts[table] = rows.length;
}

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(backup));
const parsed = JSON.parse(fs.readFileSync(output, 'utf8'));
const totalRows = Object.values(parsed.counts).reduce((sum, count) => sum + count, 0);
console.log(JSON.stringify({ output, tables: Object.keys(parsed.tables).length, totalRows, errors: parsed.errors }, null, 2));
process.exit(Object.keys(backup.errors).length ? 2 : 0);
