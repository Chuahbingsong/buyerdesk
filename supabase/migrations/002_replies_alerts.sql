-- Buyerdesk 002_replies_alerts.sql
-- Run in the Buyerdesk Supabase project (NOT MyStore Hub's qwpcxgfrmihosliineoo),
-- BEFORE deploying the code that uses it. Safe to run more than once.
--
--   1. app_settings: one row with the unreplied-chat alert settings
--   2. conversations.unreplied_alerted_for: which buyer message we already alerted for
--   3. claim_unreplied_conversations(): atomically picks chats to alert (cron only)
--   4. push_subscriptions.locale / user_agent: per-device language + label
--   5. Three sample quick replies (only if you have none yet)

-- 1. Settings (single row, id = 1)
create table if not exists public.app_settings (
  id                       smallint primary key default 1 check (id = 1),
  unreplied_alert_enabled  boolean not null default true,
  unreplied_alert_minutes  integer not null default 15 check (unreplied_alert_minutes between 5 and 720),
  updated_at               timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

drop trigger if exists trg_app_settings_updated on public.app_settings;
create trigger trg_app_settings_updated before update on public.app_settings
  for each row execute function public.set_updated_at();

alter table public.app_settings enable row level security;
drop policy if exists app_settings_auth on public.app_settings;
create policy app_settings_auth on public.app_settings for all to authenticated using (true) with check (true);

-- 2. Alert bookkeeping: equals last_message_at once that buyer message was alerted.
alter table public.conversations add column if not exists unreplied_alerted_for timestamptz;

-- 3. Claim chats whose newest message is from the buyer and has waited at least
--    p_minutes (but less than p_max_hours, so old chats never alert). Each buyer
--    message alerts once: the UPDATE … RETURNING claims it, so two overlapping
--    cron runs can't both send. Shopee only (the only platform with chat API access).
create or replace function public.claim_unreplied_conversations(
  p_minutes   integer,
  p_max_hours integer default 24,
  p_limit     integer default 50
)
returns table (id uuid, shop_id text, buyer_name text, last_message_text text, last_message_at timestamptz)
language sql
as $$
  with picked as (
    select c.id
      from public.conversations c
     where c.platform = 'shopee'
       and c.archived = false
       and c.last_message_from = 'buyer'
       and c.last_message_at <= now() - make_interval(mins => p_minutes)
       and c.last_message_at >  now() - make_interval(hours => p_max_hours)
       and c.unreplied_alerted_for is distinct from c.last_message_at
     order by c.last_message_at asc
     limit p_limit
     for update skip locked
  )
  update public.conversations c
     set unreplied_alerted_for = c.last_message_at
    from picked
   where c.id = picked.id
  returning c.id, c.shop_id, c.buyer_name, c.last_message_text, c.last_message_at;
$$;
revoke all on function public.claim_unreplied_conversations(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_unreplied_conversations(integer, integer, integer) to service_role;

create index if not exists conversations_unreplied_idx on public.conversations (last_message_at)
  where platform = 'shopee' and last_message_from = 'buyer' and archived = false;

-- 4. Push subscription details
alter table public.push_subscriptions add column if not exists locale text not null default 'en';
alter table public.push_subscriptions add column if not exists user_agent text;

-- 5. Sample quick replies (skipped if you already have any)
insert into public.quick_replies (group_name, title, body, lang, sort)
select v.group_name, v.title, v.body, v.lang, v.sort
  from (values
    ('Shipping', 'Shipped today',
     'Hi {buyer_name}, your order {order_number} was shipped today. Tracking number: {tracking_number}. Thank you for shopping with us!',
     'en', 1),
    ('Shipping', 'Tracking number',
     'Hi {buyer_name}, here is the tracking number for order {order_number}: {tracking_number}',
     'en', 2),
    ('Stock', 'Out of stock',
     'Hi {buyer_name}, sorry, this item is out of stock right now. We will restock soon. Would you like a similar item instead?',
     'en', 1)
  ) as v(group_name, title, body, lang, sort)
 where not exists (select 1 from public.quick_replies);
