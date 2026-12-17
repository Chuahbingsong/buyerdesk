-- Run after 003_store_alerts.sql in the Buyerdesk Supabase project.
-- Expect every column to be true, and alert_hour = 8, stock_level = 5.
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'app_settings'
             and column_name = 'bad_review_max_stars')                    as settings_columns,
  to_regclass('public.alert_marks')      is not null                      as marks_table,
  to_regclass('public.alert_shop_state') is not null                      as shop_state_table,
  to_regclass('public.stock_levels')     is not null                      as stock_table,
  exists (select 1 from pg_proc where proname = 'claim_alert_marks')      as claim_function,
  (select morning_summary_hour from public.app_settings where id = 1)     as alert_hour,
  (select low_stock_threshold  from public.app_settings where id = 1)     as stock_level;
