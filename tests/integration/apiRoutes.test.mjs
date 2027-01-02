import { describe, it, expect, beforeAll } from 'vitest';
import { createAccount, createUser } from '../helpers/supabase.mjs';
import { GET as placesGET } from '@/app/api/google-places/route';
import { GET as detailsGET } from '@/app/api/google-places/details/route';
import { GET as hunterGET } from '@/app/api/hunter-email/route';
import { GET as scrapeGET } from '@/app/api/scrape-emails/route';
import { POST as sendPOST } from '@/app/api/send-email/route';
import { POST as spellPOST } from '@/app/api/spell-check/route';
import { GET as statusGET } from '@/app/api/integrations/status/route';
import { GET as autopilotStateGET } from '@/app/api/autopilot/state/route';
import { POST as autopilotQueuePOST } from '@/app/api/autopilot/queue/route';
import { POST as autopilotProcessPOST } from '@/app/api/autopilot/process/route';
import { POST as autopilotControlPOST } from '@/app/api/autopilot/control/route';
import { POST as autopilotApprovalsPOST } from '@/app/api/autopilot/approvals/route';

let adminUser, operator, employee, outsider, otherAccount;

const req = (path, { token, method = 'GET', body, headers = {} } = {}) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

beforeAll(async () => {
  const account = await createAccount('API Account');
  otherAccount = await createAccount('Other API Account');
  adminUser = await createUser({ accountId: account.id, role: 'admin' });
  operator = await createUser({ accountId: account.id, role: 'operator' });
  employee = await createUser({ accountId: account.id, role: 'employee' });
  outsider = await createUser();
});

const routes = [
  ['google-places', () => placesGET(req('/api/google-places?query=offices'))],
  ['google-places/details', () => detailsGET(req('/api/google-places/details?place_id=abc'))],
  ['hunter-email', () => hunterGET(req('/api/hunter-email?domain=example.com'))],
  ['scrape-emails', () => scrapeGET(req('/api/scrape-emails?website=example.com'))],
  ['send-email', () => sendPOST(req('/api/send-email', { method: 'POST', body: { to: 'a@b.co', subject: 's', body: 'b' } }))],
  ['spell-check', () => spellPOST(req('/api/spell-check', { method: 'POST', body: { text: 'helo' } }))],
  ['integrations/status', () => statusGET(req('/api/integrations/status'))],
  ['autopilot/state', () => autopilotStateGET(req('/api/autopilot/state'))],
  ['autopilot/queue', () => autopilotQueuePOST(req('/api/autopilot/queue', { method: 'POST', body: { leadIds: [] } }))],
  ['autopilot/process', () => autopilotProcessPOST(req('/api/autopilot/process', { method: 'POST', body: {} }))],
  ['autopilot/control', () => autopilotControlPOST(req('/api/autopilot/control', { method: 'POST', body: { action: 'pause' } }))],
  ['autopilot/approvals', () => autopilotApprovalsPOST(req('/api/autopilot/approvals', { method: 'POST', body: {} }))],
];

describe('API routes require authentication', () => {
  it.each(routes)('%s rejects anonymous requests', async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(401);
  });

  it('rejects a forged token', async () => {
    const res = await placesGET(req('/api/google-places?query=x', { token: 'not-a-jwt' }));
    expect(res.status).toBe(401);
  });

  it('rejects users without a workspace', async () => {
    const res = await placesGET(req('/api/google-places?query=x', { token: outsider.token }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('no_workspace');
  });

  it('rejects a workspace header for an account the user is not in', async () => {
    const res = await placesGET(req('/api/google-places?query=x', { token: operator.token, headers: { 'x-fluxone-account': otherAccount.id } }));
    expect(res.status).toBe(403);
  });
});

describe('API route roles and configuration', () => {
  it('blocks employees from paid lead-search APIs', async () => {
    const res = await placesGET(req('/api/google-places?query=x', { token: employee.token }));
    expect(res.status).toBe(403);
  });

  it('reports missing server keys without leaking anything', async () => {
    const res = await placesGET(req('/api/google-places?query=offices', { token: operator.token }));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('not_configured');
    const hunter = await hunterGET(req('/api/hunter-email?domain=example.com', { token: operator.token }));
    expect(hunter.status).toBe(503);
  });

  it('validates Hunter domains', async () => {
    const res = await hunterGET(req('/api/hunter-email?domain=example.com%26api_key%3Dx', { token: operator.token }));
    expect(res.status).toBe(400);
  });

  it.each([
    'http://127.0.0.1:54321/rest/v1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/',
    'http://10.0.0.1/',
    'file:///etc/passwd',
  ])('scrape-emails refuses %s', async (website) => {
    const res = await scrapeGET(req(`/api/scrape-emails?website=${encodeURIComponent(website)}`, { token: operator.token }));
    expect(res.status).toBe(400);
  });

  it('send-email allows admin and operator members but stays disabled by default', async () => {
    const asEmployee = await sendPOST(req('/api/send-email', { token: employee.token, method: 'POST', body: { to: 'a@b.co', subject: 's', body: 'b' } }));
    expect(asEmployee.status).toBe(403);
    const messageRecordId = '00000000-0000-4000-8000-000000000000';
    const asOperator = await sendPOST(req('/api/send-email', { token: operator.token, method: 'POST', body: { messageRecordId } }));
    expect(asOperator.status).toBe(503);
    expect((await asOperator.json()).code).toBe('sending_disabled');
    const asAdmin = await sendPOST(req('/api/send-email', { token: adminUser.token, method: 'POST', body: { messageRecordId } }));
    expect(asAdmin.status).toBe(503);
    expect((await asAdmin.json()).code).toBe('sending_disabled');
  });

  it('integration status is admin-only and returns booleans only', async () => {
    expect((await statusGET(req('/api/integrations/status', { token: operator.token }))).status).toBe(403);
    const res = await statusGET(req('/api/integrations/status', { token: adminUser.token }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ googlePlaces: false, hunter: false, legacySmtp: false });
  });

  it('spell-check works for any member', async () => {
    const res = await spellPOST(req('/api/spell-check', { token: employee.token, method: 'POST', body: { text: 'helo world' } }));
    expect(res.status).toBe(200);
  });
});
