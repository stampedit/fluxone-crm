-- FluxOne 2.0 Phase D: Gmail/Google Workspace as a first-class mailbox provider.
-- Additive only; existing Microsoft connections and durable outreach state are preserved.

alter table public.mailbox_connections
  drop constraint if exists mailbox_connections_provider_check;
alter table public.mailbox_connections
  add constraint mailbox_connections_provider_check
  check (provider in ('microsoft', 'gmail')) not valid;

alter table public.mailbox_connections
  add column if not exists is_primary boolean not null default false;

-- At most one explicitly selected primary mailbox provider per account. The
-- application fails closed if multiple providers are connected without one.
create unique index if not exists mailbox_connections_one_primary_idx
  on public.mailbox_connections(account_id)
  where is_primary;

-- A sole pre-existing connected Microsoft mailbox remains usable without a
-- silent provider switch. New multi-provider workspaces must choose explicitly.
update public.mailbox_connections c
set is_primary = true
where c.status = 'connected'
  and not exists (
    select 1 from public.mailbox_connections other
    where other.account_id = c.account_id
      and other.status = 'connected'
      and other.id <> c.id
  )
  and not exists (
    select 1 from public.mailbox_connections chosen
    where chosen.account_id = c.account_id
      and chosen.is_primary
  );

create or replace function public.set_primary_mailbox_provider(p_account_id uuid, p_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_provider not in ('microsoft', 'gmail') then
    raise exception 'Unsupported mailbox provider' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.mailbox_connections
    where account_id = p_account_id and provider = p_provider
  ) then
    raise exception 'Mailbox provider is not connected' using errcode = '23503';
  end if;

  update public.mailbox_connections
  set is_primary = false, updated_at = now()
  where account_id = p_account_id and is_primary = true;

  update public.mailbox_connections
  set is_primary = true, updated_at = now()
  where account_id = p_account_id and provider = p_provider;
end;
$$;

grant select (is_primary) on public.mailbox_connections to authenticated;

create or replace view public.mailbox_connection_status
with (security_invoker = true) as
select id, account_id, provider, email, display_name, microsoft_user_id, tenant_id,
       access_token_expires_at, scopes, status, connected_by, last_error,
       last_sync_at, created_at, updated_at, is_primary
from public.mailbox_connections;
