import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const TABLE_ORDER = [
  'accounts',
  'users',
  'account_members',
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

const CONFLICT_TARGETS = {
  account_members: 'account_id,user_id',
};

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const hasFlag = (name) => process.argv.includes(name);
const readEnvFile = (file) => {
  if (!file || !fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    return match ? [match[1], match[2].trim().replace(/^['"]|['"]$/g, '')] : null;
  }).filter(Boolean));
};

const envFile = argValue('--env-file') || '.env.local';
const env = { ...readEnvFile(envFile), ...process.env };
const prefix = argValue('--prefix') || '';
const pick = (...names) => names.map((name) => env[name]).find(Boolean);
const url = pick(`${prefix}SUPABASE_URL`, 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
const serviceKey = pick(`${prefix}SUPABASE_SERVICE_ROLE_KEY`, 'SUPABASE_SERVICE_ROLE_KEY');
const file = path.resolve(argValue('--file') || '');
const dryRun = hasFlag('--dry-run');
const confirmHost = argValue('--confirm-host');

if (!file || !fs.existsSync(file)) {
  console.error('Missing backup file. Use --file backups/<backup>.json');
  process.exit(1);
}
if (!url || !serviceKey) {
  console.error('Missing target Supabase URL or service-role key. Use --env-file/--prefix or environment variables.');
  process.exit(1);
}
const targetHost = new URL(url).host;
if (confirmHost !== targetHost) {
  console.error(`Refusing restore without --confirm-host ${targetHost}. This protects against restoring into the wrong project.`);
  process.exit(1);
}

const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
if (backup.format !== 'fluxone-logical-json-v1' || !backup.tables || typeof backup.tables !== 'object') {
  console.error('Unsupported backup format.');
  process.exit(1);
}

const unknownTables = Object.keys(backup.tables).filter((table) => !TABLE_ORDER.includes(table));
if (unknownTables.length) {
  console.error(`Backup contains tables this restore script does not recognize: ${unknownTables.join(', ')}`);
  process.exit(1);
}

const planned = TABLE_ORDER
  .map((table) => ({ table, rows: Array.isArray(backup.tables[table]) ? backup.tables[table] : [], conflict: CONFLICT_TARGETS[table] || 'id' }))
  .filter(({ rows, conflict }) => rows.length && rows.every((row) => conflict.split(',').every((column) => row?.[column])));

if (dryRun) {
  console.log(JSON.stringify({
    dryRun: true,
    backupHost: backup.supabaseHost,
    targetHost,
    tables: planned.length,
    rows: planned.reduce((sum, item) => sum + item.rows.length, 0),
    restoreOrder: planned.map(({ table, rows, conflict }) => ({ table, rows: rows.length, conflict })),
  }, null, 2));
  process.exit(0);
}

const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const results = [];
const errors = {};
for (const { table, rows, conflict } of planned) {
  for (let offset = 0; offset < rows.length; offset += 500) {
    const chunk = rows.slice(offset, offset + 500);
    const { error } = await client.from(table).upsert(chunk, { onConflict: conflict });
    if (error) {
      errors[table] = error.message;
      break;
    }
  }
  if (!errors[table]) results.push({ table, rows: rows.length });
}

console.log(JSON.stringify({ restoredTables: results.length, restoredRows: results.reduce((sum, item) => sum + item.rows, 0), results, errors }, null, 2));
process.exit(Object.keys(errors).length ? 2 : 0);
