-- =============================================================================
-- 0014 · Enum values for the YouTube integration
--
-- Separate file because PostgreSQL cannot use a new enum value in the same
-- transaction that adds it (0015 uses both).
--   * 'YouTube Video': imported videos. The API does not say whether a video is an
--     editorial, an interview or a business story, so none of those is assumed.
--   * 'Investment Interest': requested AI category with no existing equivalent.
-- Not reversible (PostgreSQL cannot drop enum values); unused values are harmless.
-- =============================================================================
alter type public.content_source_type add value if not exists 'YouTube Video' after 'YouTube Business Story';
alter type public.comment_category    add value if not exists 'Investment Interest' after 'Entrepreneurial Interest';
