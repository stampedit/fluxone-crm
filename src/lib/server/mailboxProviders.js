import { getServiceSupabase } from '@/lib/server/microsoftGraph';

export class MailboxProviderError extends Error {
  constructor(message, code = 'mailbox_provider_error') {
    super(message);
    this.name = 'MailboxProviderError';
    this.code = code;
  }
}

export async function listMailboxConnections(accountId) {
  const { data, error } = await getServiceSupabase()
    .from('mailbox_connections')
    .select('id,provider,email,display_name,status,is_primary,access_token_expires_at,scopes,last_sync_at,last_error')
    .eq('account_id', accountId)
    .order('provider', { ascending: true });
  if (error) throw new MailboxProviderError('Could not load workspace mailbox providers.', 'mailbox_unavailable');
  return data || [];
}

export async function getSelectedMailboxConnection(accountId) {
  const connections = await listMailboxConnections(accountId);
  const explicitPrimary = connections.find((connection) => connection.is_primary);
  if (explicitPrimary) {
    if (explicitPrimary.status !== 'connected') {
      throw new MailboxProviderError('The selected primary mailbox is disconnected or expired. Reconnect it or explicitly choose another provider.', 'primary_mailbox_unavailable');
    }
    return explicitPrimary;
  }

  const connected = connections.filter((connection) => connection.status === 'connected');
  if (connected.length === 1) return connected[0];
  if (connected.length > 1) {
    throw new MailboxProviderError('Multiple mailbox providers are connected. Explicitly choose a primary provider before sending.', 'mailbox_provider_not_selected');
  }
  return null;
}

export async function chooseSendingProvider(accountId) {
  const connection = await getSelectedMailboxConnection(accountId);
  if (connection) return { provider: connection.provider, connection };
  if (process.env.LEGACY_SMTP_ENABLED === 'true') return { provider: 'legacy_smtp', connection: null };
  return null;
}

export async function hasOtherPrimaryMailbox(service, { accountId, provider }) {
  const { data, error } = await service
    .from('mailbox_connections')
    .select('id')
    .eq('account_id', accountId)
    .eq('is_primary', true)
    .neq('provider', provider)
    .limit(1);
  if (error) throw error;
  return Boolean(data?.length);
}
