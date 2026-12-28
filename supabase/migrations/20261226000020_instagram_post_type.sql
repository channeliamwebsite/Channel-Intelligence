-- =============================================================================
-- 0020 · Enum value for Instagram posts that are not Reels
--
-- Separate file because PostgreSQL cannot use a new enum value in the same
-- transaction that adds it (0021 uses it).
-- Not reversible (PostgreSQL cannot drop enum values); an unused value is harmless.
-- =============================================================================
alter type public.content_source_type add value if not exists 'Instagram Post' after 'Instagram Reel';
