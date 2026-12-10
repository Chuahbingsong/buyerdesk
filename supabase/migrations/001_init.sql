-- Buyerdesk 001_init.sql
-- Run in the NEW Buyerdesk Supabase project (NOT MyStore Hub's qwpcxgfrmihosliineoo).
-- Single user app: turn OFF "Allow new users to sign up" in Auth settings after creating your user.
-- Tokens are NOT stored here: MyStore Hub owns Shopee/TikTok tokens (Buyerdesk asks via ?action=get_token).

create extension if not exists pgcrypto;

-- updated_at helper
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- Shops shown in the inbox (mirrors MyStore Hub's connected shops, no tokens)
create table if not exists public.shops (
  id           uuid primary key default gen_random_uuid(),
  platform     text not null check (platform in ('shopee','lazada','tiktok','website')),
  shop_id      text not null,
  shop_name    text not null,
  region       text not null default 'MY',
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (platform, shop_id)
);

-- One row per buyer conversation per shop
create table if not exists public.conversations (
  id                 uuid primary key default gen_random_uuid(),
  platform           text not null check (platform in ('shopee','lazada','tiktok','website')),
  shop_id            text not null,
  conversation_id    text not null,
  buyer_id           text,
  buyer_name         text,
  buyer_avatar       text,
  last_message_text  text,
  last_message_at    timestamptz,
  last_message_from  text check (last_message_from in ('buyer','seller','system')),
  unread_count       integer not null default 0,
  pinned             boolean not null default false,
  archived           boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (platform, shop_id, conversation_id),
  foreign key (platform, shop_id) references public.shops (platform, shop_id) on update cascade
);
create index if not exists conversations_last_msg_idx on public.conversations (last_message_at desc);
create index if not exists conversations_buyer_idx    on public.conversations (platform, shop_id, buyer_id);
create index if not exists conversations_unread_idx   on public.conversations (unread_count) where unread_count > 0;

-- Messages (text in DB; images stay on platform CDN, only URL stored in content)
create table if not exists public.messages (
  id                 uuid primary key default gen_random_uuid(),
  conversation_uuid  uuid not null references public.conversations (id) on delete cascade,
  platform           text not null,
  message_id         text not null,
  from_role          text not null check (from_role in ('buyer','seller','system')),
  message_type       text not null default 'text',   -- text, image, sticker, item, order, etc.
  text               text,
  content            jsonb,                           -- raw-ish payload: image url, item_id, order_sn...
  status             text not null default 'sent',    -- sending, sent, failed
  created_at         timestamptz not null,            -- platform time (UTC)
  inserted_at        timestamptz not null default now(),
  unique (platform, message_id)
);
create index if not exists messages_conv_time_idx on public.messages (conversation_uuid, created_at desc);

-- Quick replies
create table if not exists public.quick_replies (
  id          uuid primary key default gen_random_uuid(),
  group_name  text not null default 'General',
  title       text not null,
  body        text not null,
  lang        text not null default 'en' check (lang in ('en','zh','ms')),
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Web push subscriptions (one per device/browser)
create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  device_label  text,
  created_at    timestamptz not null default now()
);

-- updated_at triggers
drop trigger if exists trg_shops_updated on public.shops;
create trigger trg_shops_updated before update on public.shops
  for each row execute function public.set_updated_at();
drop trigger if exists trg_conversations_updated on public.conversations;
create trigger trg_conversations_updated before update on public.conversations
  for each row execute function public.set_updated_at();
drop trigger if exists trg_quick_replies_updated on public.quick_replies;
create trigger trg_quick_replies_updated before update on public.quick_replies
  for each row execute function public.set_updated_at();

-- RLS: single user (sign-ups disabled), any authenticated user = you
alter table public.shops              enable row level security;
alter table public.conversations      enable row level security;
alter table public.messages           enable row level security;
alter table public.quick_replies      enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists shops_auth on public.shops;
create policy shops_auth on public.shops for all to authenticated using (true) with check (true);
drop policy if exists conversations_auth on public.conversations;
create policy conversations_auth on public.conversations for all to authenticated using (true) with check (true);
drop policy if exists messages_auth on public.messages;
create policy messages_auth on public.messages for all to authenticated using (true) with check (true);
drop policy if exists quick_replies_auth on public.quick_replies;
create policy quick_replies_auth on public.quick_replies for all to authenticated using (true) with check (true);
drop policy if exists push_subs_own on public.push_subscriptions;
create policy push_subs_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Realtime: only these two tables (client subscribes narrowly)
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='conversations') then
    alter publication supabase_realtime add table public.conversations;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
