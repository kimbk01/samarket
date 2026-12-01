-- Ads design v4 section 4 (Owner approved 2026-12-01): lounge feed banner = one required 2:1 image.
-- Wide cells (cell width/height > 2.75) crop the 3.6:1 safe band out of the 2:1 image at this anchor,
-- unless an optional separate wide image (image_url_wide) is uploaded.
-- null = center (web reads a missing column or null as center).
-- Rollback: supabase/rollback/20271201170000_feed_ad_wide_anchor_rollback.sql

alter table public.feed_ad_creatives add column if not exists image_wide_anchor text;
alter table public.feed_ad_request_creatives add column if not exists image_wide_anchor text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'feed_ad_creatives_image_wide_anchor_check'
      and conrelid = 'public.feed_ad_creatives'::regclass
  ) then
    alter table public.feed_ad_creatives
      add constraint feed_ad_creatives_image_wide_anchor_check
      check (image_wide_anchor is null or image_wide_anchor in ('top', 'center', 'bottom'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'feed_ad_request_creatives_image_wide_anchor_check'
      and conrelid = 'public.feed_ad_request_creatives'::regclass
  ) then
    alter table public.feed_ad_request_creatives
      add constraint feed_ad_request_creatives_image_wide_anchor_check
      check (image_wide_anchor is null or image_wide_anchor in ('top', 'center', 'bottom'));
  end if;
end
$$;

comment on column public.feed_ad_creatives.image_wide_anchor is
  'Lounge feed banner: where the 3.6:1 safe band sits in the 2:1 image (top|center|bottom, null = center). Used only when image_url_wide is empty.';
comment on column public.feed_ad_request_creatives.image_wide_anchor is
  'Member lounge banner request: safe band anchor (top|center|bottom, null = center).';
