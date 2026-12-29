-- Run this ONCE in the Supabase SQL editor after deploying the functions.
-- Replace <PROJECT_REF> and <CRON_SECRET> (the same value you set with `supabase secrets set`).

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'zolo-scan',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/scan',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<CRON_SECRET>'),
    body := '{}'::jsonb
  );
  $$
);

-- To stop it later: select cron.unschedule('zolo-scan');

-- Briefing Calls: every 5 minutes (calls opted-in students at their chosen time, plus retries and callbacks).
select cron.schedule(
  'zolo-briefings',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/briefing-scheduler',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<CRON_SECRET>'),
    body := '{}'::jsonb
  );
  $$
);
-- To stop it: select cron.unschedule('zolo-briefings');
