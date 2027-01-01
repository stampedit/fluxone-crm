-- Audit trail for authenticated external-agent and MCP-compatible actions.
-- Server writes use the service role; workspace members can read their own audit history.

create table if not exists public.agent_audit_log (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  status text not null default 'success',
  input_summary jsonb not null default '{}'::jsonb,
  output_summary jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  check (status in ('success', 'failed')),
  check (length(action) <= 120)
);

create index if not exists agent_audit_log_account_created_idx
  on public.agent_audit_log(account_id, created_at desc);
create index if not exists agent_audit_log_account_action_idx
  on public.agent_audit_log(account_id, action, created_at desc);

alter table public.agent_audit_log enable row level security;
revoke all on public.agent_audit_log from anon;

create policy agent_audit_log_select on public.agent_audit_log for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));

drop trigger if exists agent_audit_log_prevent_account_move on public.agent_audit_log;
create trigger agent_audit_log_prevent_account_move
  before update on public.agent_audit_log
  for each row execute function public.prevent_account_reassignment();
