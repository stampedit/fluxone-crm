alter table public.lead_campaigns
  add column if not exists initial_message_type text not null default 'initial';

alter table public.lead_campaigns
  alter column follow_up_intervals_business_days set default '{4,7,9}',
  alter column max_follow_ups set default 3;

alter table public.lead_campaigns drop constraint if exists lead_campaigns_status_check;
alter table public.lead_campaigns add constraint lead_campaigns_status_check
  check (status in ('draft', 'active', 'paused', 'completed', 'cancelled')) not valid;

alter table public.lead_campaigns drop constraint if exists lead_campaigns_initial_message_type_check;
alter table public.lead_campaigns add constraint lead_campaigns_initial_message_type_check
  check (initial_message_type in ('initial', 'shortDirect', 'walkthroughInvite', 'backupOffer')) not valid;

create index if not exists lead_messages_due_followups_idx
  on public.lead_messages(account_id, campaign_id, status, scheduled_for)
  where parent_message_id is not null and direction = 'outbound';
