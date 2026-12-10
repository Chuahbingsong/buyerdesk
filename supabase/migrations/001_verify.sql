-- Buyerdesk 001 verify: expect 5 tables, rls_on = true for all, 2 realtime tables
select t.tablename,
       t.rowsecurity as rls_on,
       exists (select 1 from pg_publication_tables p
               where p.pubname = 'supabase_realtime' and p.tablename = t.tablename) as realtime
from pg_tables t
where t.schemaname = 'public'
  and t.tablename in ('shops','conversations','messages','quick_replies','push_subscriptions')
order by t.tablename;
