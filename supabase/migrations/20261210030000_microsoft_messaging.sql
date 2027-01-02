-- FluxOne 2.0 Phase B: Microsoft mailbox connections and durable outreach messages.
-- Additive only. Access remains scoped by active account membership.

-- 1. Mailbox connections ------------------------------------------------------
create table if not exists public.mailbox_connections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  provider text not null default 'microsoft' check (provider = 'microsoft'),
  email text not null,
  display_name text,
  microsoft_user_id text,
  tenant_id text not null,
  access_token_encrypted text not null,
  refresh_token_encrypted text not null,
  access_token_expires_at timestamptz,
  scopes text[] not null default '{}',
  status text not null default 'connected' check (status in ('connected', 'expired', 'error', 'disconnected')),
  connected_by uuid references auth.users(id) on delete set null,
  last_error text,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, provider)
);

create index if not exists mailbox_connections_account_id_idx on public.mailbox_connections(account_id);

alter table public.mailbox_connections enable row level security;
revoke all on public.mailbox_connections from anon;

create policy mailbox_connections_select on public.mailbox_connections for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));
create policy mailbox_connections_insert on public.mailbox_connections for insert to authenticated
  with check (public.is_account_member(account_id, array['admin']));
create policy mailbox_connections_update on public.mailbox_connections for update to authenticated
  using (public.is_account_member(account_id, array['admin']))
  with check (public.is_account_member(account_id, array['admin']));
create policy mailbox_connections_delete on public.mailbox_connections for delete to authenticated
  using (public.is_account_member(account_id, array['admin']));

-- 2. Durable message data ------------------------------------------------------
alter table public.lead_messages add column if not exists recipient_email text;
alter table public.lead_messages add column if not exists sender_email text;
alter table public.lead_messages add column if not exists direction text not null default 'outbound';
alter table public.lead_messages add column if not exists provider text not null default 'manual';
alter table public.lead_messages add column if not exists provider_message_id text;
alter table public.lead_messages add column if not exists conversation_id text;
alter table public.lead_messages add column if not exists internet_message_id text;
alter table public.lead_messages add column if not exists html_body text;
alter table public.lead_messages add column if not exists attachments_metadata jsonb not null default '[]'::jsonb;
alter table public.lead_messages add column if not exists scheduled_for timestamptz;
alter table public.lead_messages add column if not exists approved_at timestamptz;
alter table public.lead_messages add column if not exists approved_by uuid references auth.users(id) on delete set null;
alter table public.lead_messages add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.lead_messages add column if not exists sent_by uuid references auth.users(id) on delete set null;
alter table public.lead_messages add column if not exists error text;
alter table public.lead_messages alter column sent_at drop default;

alter table public.lead_messages drop constraint if exists lead_messages_status_check;
alter table public.lead_messages add constraint lead_messages_status_check
  check (status in ('draft', 'approved', 'queued', 'scheduled', 'sent', 'failed', 'received'))
  not valid;
alter table public.lead_messages drop constraint if exists lead_messages_direction_check;
alter table public.lead_messages add constraint lead_messages_direction_check
  check (direction in ('outbound', 'inbound'))
  not valid;

create index if not exists lead_messages_lead_id_idx on public.lead_messages(lead_id);
create index if not exists lead_messages_account_status_idx on public.lead_messages(account_id, status);
create index if not exists lead_messages_conversation_idx on public.lead_messages(account_id, conversation_id);
create index if not exists lead_messages_provider_message_idx on public.lead_messages(provider, provider_message_id);

-- Delivery outcomes are written only by the authenticated server route using the
-- service role. Browser members may create and edit drafts/scheduled/approved
-- rows, but cannot mark provider status, timestamps, or provider IDs themselves.
drop policy if exists lead_messages_insert on public.lead_messages;
drop policy if exists lead_messages_update on public.lead_messages;

create policy lead_messages_insert on public.lead_messages for insert to authenticated
  with check (
    public.is_account_member(account_id, array['admin','operator'])
    and status in ('draft', 'approved', 'scheduled')
    and coalesce(provider, 'pending') in ('pending', 'manual')
    and sent_at is null
    and provider_message_id is null
  );
create policy lead_messages_update on public.lead_messages for update to authenticated
  using (
    public.is_account_member(account_id, array['admin','operator'])
    and status in ('draft', 'approved', 'scheduled')
    and coalesce(provider, 'pending') in ('pending', 'manual')
  )
  with check (
    public.is_account_member(account_id, array['admin','operator'])
    and status in ('draft', 'approved', 'scheduled')
    and coalesce(provider, 'pending') in ('pending', 'manual')
    and sent_at is null
    and provider_message_id is null
  );

-- 3. Attachment binaries for drafts -------------------------------------------
-- Inline sending is intentionally small enough for Vercel and Microsoft Graph's
-- simple fileAttachment flow. Larger files need a later upload-session design.
create table if not exists public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.lead_messages(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  filename text not null,
  content_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 2097152),
  content_base64 text not null,
  created_at timestamptz not null default now(),
  check (octet_length(content_base64) <= 2800000)
);

create index if not exists message_attachments_message_idx on public.message_attachments(message_id);
create index if not exists message_attachments_account_idx on public.message_attachments(account_id);

alter table public.message_attachments enable row level security;
revoke all on public.message_attachments from anon;

create policy message_attachments_select on public.message_attachments for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));
create policy message_attachments_insert on public.message_attachments for insert to authenticated
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy message_attachments_update on public.message_attachments for update to authenticated
  using (public.is_account_member(account_id, array['admin','operator']))
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy message_attachments_delete on public.message_attachments for delete to authenticated
  using (public.is_account_member(account_id, array['admin']));
