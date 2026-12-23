-- Reverses migration 0015 by hand. NOT run by any tool.
-- It deletes data: figures, sync state, job progress and AI attempt counters
-- added by 0015. Imported videos and comments themselves stay.
-- The enum values of 0014 stay (PostgreSQL cannot drop them).
begin;
drop view public.v_comments, public.v_content_sources;
drop trigger comments_reset_stale_classification on public.comments;
drop function public.authorize_integration_action(uuid, text), public.start_ingestion_run(uuid, text, jsonb),
  public.cancel_ingestion_run(uuid), public.resume_ingestion_run(uuid), public.disconnect_youtube(uuid),
  public.ingestion_overview(uuid), public.save_youtube_connection(uuid, uuid, jsonb),
  public.record_integration_check(uuid, public.integration_provider, boolean, text, integer),
  public.claim_ingestion_run(uuid), public.save_run_progress(uuid, uuid, jsonb, integer),
  public.release_ingestion_run(uuid, uuid), public.finish_ingestion_run(uuid, uuid, text, text, integer),
  public.upsert_youtube_videos(uuid, uuid, jsonb, jsonb, integer), public.next_comment_source(uuid, uuid),
  public.upsert_youtube_comments(uuid, uuid, uuid, jsonb, jsonb, integer),
  public.finish_comment_source(uuid, uuid, uuid, text, text, timestamptz, integer),
  public.claim_comments_for_classification(uuid, uuid, integer),
  public.record_comment_classifications(uuid, uuid, text, text, jsonb, jsonb, integer, integer),
  public.release_claimed_comments(uuid, uuid, uuid[]),
  private.source_is_due(public.content_sources, public.ingestion_runs), private.reset_stale_classification(),
  private.touch_run(uuid, uuid, jsonb, integer), private.fail_run(uuid, text, text), private.quota_today();

do $$
declare t text;
begin
  foreach t in array array['content_sources', 'social_identities', 'integrations'] loop
    execute format('drop trigger %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function audit.log_change()', t || '_audit', t);
  end loop;
end;
$$;

update public.content_sources set source_type = 'YouTube Editorial' where source_type = 'YouTube Video';
alter table public.content_sources
  drop constraint content_sources_type_matches_platform,
  add constraint content_sources_type_matches_platform check (
       (platform = 'YouTube'   and source_type in ('YouTube Editorial', 'YouTube Interview', 'YouTube Business Story'))
    or (platform = 'Instagram' and source_type = 'Instagram Reel')
    or (platform = 'Facebook'  and source_type = 'Facebook Post')
    or (platform = 'Meta Ads'  and source_type = 'Meta Campaign')),
  drop column description, drop column thumbnail_url, drop column channel_external_id, drop column view_count,
  drop column like_count, drop column comment_count, drop column metadata_synced_at, drop column ingestion_status,
  drop column ingestion_error, drop column ingestion_checked_at, drop column comment_count_at_sync,
  drop column last_ingestion_run_id;
alter table public.integrations drop column quota_day, drop column quota_units_used, drop column last_tested_at;
alter table public.social_identities drop column is_placeholder;
alter table public.comments drop column source_updated_at, drop column reply_count, drop column last_seen_at,
  drop column removed_from_source_at, drop column classification_attempts, drop column classification_error,
  drop column classification_claimed_until;
drop trigger ingestion_runs_updated_at on public.ingestion_runs;
alter table public.ingestion_runs drop column kind, drop column requested_by, drop column params, drop column items_total,
  drop column items_failed, drop column videos_found, drop column videos_processed, drop column quota_units,
  drop column input_tokens, drop column output_tokens, drop column slices, drop column outcome_code,
  drop column lease_token, drop column lease_expires_at, drop column updated_at;
create view public.v_content_sources with (security_invoker = true) as
select s.id, s.workspace_id, s.platform, s.source_type, s.title, s.url, s.external_content_id, s.account_name,
       s.collection_status, s.integration_id, s.published_at, s.last_collected_at, s.created_by,
       s.created_at, s.updated_at,
       (select count(*) from public.comments c
        where c.workspace_id = s.workspace_id and c.content_source_id = s.id)::integer as comments_collected
from public.content_sources s;

create view public.v_comments with (security_invoker = true) as
select c.id, c.workspace_id, c.content_source_id, c.social_identity_id, c.parent_comment_id, c.interaction_type,
       c.external_comment_id, c.external_parent_id, c.comment_text, c.like_count, c.published_at, c.collected_at,
       c.processing_status, c.category, c.sentiment, c.business_intent, c.editorial_relevance,
       c.partnership_interest, c.sponsorship_interest, c.event_interest, c.advisory_interest, c.industry,
       c.relevance_score, c.industry_keywords, c.suggested_opportunity, c.is_business_relevant,
       c.classification_analysis_id, c.classified_at, c.relevance_overridden_by, c.relevance_overridden_at,
       c.created_at, c.updated_at,
       s.platform, s.title as content_title, s.url as content_url,
       i.person_profile_id as commenter_id, i.username as commenter_username,
       i.display_name as commenter_display_name, i.avatar_url as commenter_avatar_url, i.match_status,
       array(
         select r.id from public.comments r
         left join public.social_identities ri on ri.workspace_id = r.workspace_id and ri.id = r.social_identity_id
         where r.workspace_id = c.workspace_id and r.id <> c.id
           and (r.social_identity_id = c.social_identity_id
                or (i.person_profile_id is not null and ri.person_profile_id = i.person_profile_id)
                or r.id = c.parent_comment_id or r.parent_comment_id = c.id)
         order by r.published_at desc
         limit 50) as related_comment_ids
from public.comments c
join public.content_sources s on s.workspace_id = c.workspace_id and s.id = c.content_source_id
join public.social_identities i on i.workspace_id = c.workspace_id and i.id = c.social_identity_id;

grant select on public.v_content_sources, public.v_comments to authenticated;
commit;
