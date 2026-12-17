-- Run after 002_replies_alerts.sql in the Buyerdesk Supabase project.
-- Expect: settings_row = 1, alert_column = 1, claim_function = 1, locale_column = 1, quick_replies >= 1
select
  (select count(*) from public.app_settings where id = 1)                                   as settings_row,
  (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'conversations'
       and column_name = 'unreplied_alerted_for')                                            as alert_column,
  (select count(*) from pg_proc where proname = 'claim_unreplied_conversations')            as claim_function,
  (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'push_subscriptions'
       and column_name = 'locale')                                                           as locale_column,
  (select count(*) from public.quick_replies)                                                as quick_replies,
  (select unreplied_alert_minutes from public.app_settings where id = 1)                     as alert_minutes;
