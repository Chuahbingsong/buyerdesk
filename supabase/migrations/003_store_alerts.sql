-- Buyerdesk 003_store_alerts.sql
-- Run in the Buyerdesk Supabase project (NOT MyStore Hub's qwpcxgfrmihosliineoo),
-- AFTER 002_replies_alerts.sql and BEFORE deploying the code that uses it.
-- Safe to run more than once. Nothing here touches MyStore Hub's database:
-- Buyerdesk only READS MyStore Hub's orders/products/stores, and keeps all of
-- its own alert bookkeeping in these tables.
--
--   1. app_settings: on/off switch + options for each store alert
--   2. alert_marks: what was already announced (low-stock items, return orders)
--   3. claim_alert_marks(): atomically records new marks (cron only)
--   4. alert_shop_state: per-shop review watermark and stock-read progress
--   5. stock_levels: Lazada + TikTok stock read by Buyerdesk (Shopee stock comes
--      from MyStore Hub's own products table)

-- 1. Settings (the single app_settings row from 002)
alter table public.app_settings add column if not exists low_stock_enabled       boolean not null default true;
alter table public.app_settings add column if not exists low_stock_threshold     integer not null default 5;
alter table public.app_settings add column if not exists morning_summary_enabled boolean not null default true;
alter table public.app_settings add column if not exists morning_summary_hour    integer not null default 8;
alter table public.app_settings add column if not exists returns_enabled         boolean not null default true;
alter table public.app_settings add column if not exists bad_reviews_enabled     boolean not null default true;
alter table public.app_settings add column if not exists bad_review_max_stars    integer not null default 3;
-- Malaysia date the last morning summary went out (claimed by the cron).
alter table public.app_settings add column if not exists last_summary_date       date;

alter table public.app_settings drop constraint if exists app_settings_low_stock_threshold_check;
alter table public.app_settings add constraint app_settings_low_stock_threshold_check
  check (low_stock_threshold between 0 and 9999);
alter table public.app_settings drop constraint if exists app_settings_morning_summary_hour_check;
alter table public.app_settings add constraint app_settings_morning_summary_hour_check
  check (morning_summary_hour between 0 and 23);
alter table public.app_settings drop constraint if exists app_settings_bad_review_max_stars_check;
alter table public.app_settings add constraint app_settings_bad_review_max_stars_check
  check (bad_review_max_stars between 1 and 4);

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- 2. Alert marks. kind = 'low_stock' | 'return'; ref = '<MyStore Hub store id>:<item or order id>'.
--    A low-stock mark is deleted when the item is restocked, so it can alert again.
create table if not exists public.alert_marks (
  kind        text not null,
  ref         text not null,
  created_at  timestamptz not null default now(),
  primary key (kind, ref)
);
alter table public.alert_marks enable row level security; -- no policies: service role only

-- 3. Inserts the refs not yet marked and returns only those (the ones to announce).
--    Two overlapping cron runs can't both claim the same ref.
create or replace function public.claim_alert_marks(p_kind text, p_refs text[])
returns setof text
language sql
as $$
  insert into public.alert_marks (kind, ref)
  select p_kind, r from unnest(p_refs) as r
  on conflict (kind, ref) do nothing
  returning ref;
$$;
revoke all on function public.claim_alert_marks(text, text[]) from public, anon, authenticated;
grant execute on function public.claim_alert_marks(text, text[]) to service_role;

-- 4. Per MyStore Hub shop
create table if not exists public.alert_shop_state (
  msh_store_id          uuid primary key,
  platform              text not null,
  returns_seeded_at     timestamptz,  -- first run stamps existing returns silently
  review_watermark      timestamptz,  -- newest Shopee review already seen
  review_checked_at     timestamptz,
  stock_cursor          text,         -- Lazada/TikTok stock read in progress
  stock_pass_started_at timestamptz,
  stock_synced_at       timestamptz,
  updated_at            timestamptz not null default now()
);
drop trigger if exists trg_alert_shop_state_updated on public.alert_shop_state;
create trigger trg_alert_shop_state_updated before update on public.alert_shop_state
  for each row execute function public.set_updated_at();
alter table public.alert_shop_state enable row level security; -- service role only

-- 5. Lazada + TikTok stock
create table if not exists public.stock_levels (
  msh_store_id  uuid not null,
  platform      text not null,
  product_id    text not null,
  title         text,
  stock         integer,
  listed        boolean not null default true,
  synced_at     timestamptz not null default now(),
  primary key (msh_store_id, product_id)
);
create index if not exists stock_levels_low_idx on public.stock_levels (msh_store_id, stock) where listed;
alter table public.stock_levels enable row level security; -- service role only

notify pgrst, 'reload schema';
