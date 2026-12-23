-- =============================================================================
-- 0017 · Daily deletion of expired YouTube data
--
-- One job, once a day, inside the database. It calls no API and costs no quota.
-- See its runs:  select * from cron.job_run_details order by start_time desc limit 10;
-- Stop it:       select cron.unschedule('youtube-data-expiry');
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron with schema pg_catalog';
    execute 'grant usage on schema cron to postgres';
    execute 'grant all privileges on all tables in schema cron to postgres';
  end if;
end;
$$;

-- Fails loudly without pg_cron: imported data must not be kept with nothing to delete it.
-- 20:30 UTC = 02:00 in India.
select cron.schedule('youtube-data-expiry', '30 20 * * *', 'select private.purge_expired_youtube_data()');
