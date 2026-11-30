-- 라운지 배너 = 글 카드 1칸 · 기기별 그림 2종 (Owner 「설계대로 구현」 2026-11-30)
-- 설계: docs/audit/lounge-pawn-banner-2026-11-30/report.html (3-2 · 3-5)
-- 바꾼 것:
--   1) feed_ad_creatives · feed_ad_request_creatives 에 image_url_wide (와이드형 3.6:1 그림 주소, 없으면 null) 추가.
--      기존 image_url = 모바일형(2:1) 으로 쓴다. 거래(마켓) 배너는 image_url 한 장 그대로.
--   2) 사진 정리 작업이 와이드형 그림을 지우지 않게 「쓰는 곳」 목록에 2줄 추가 (회원 업로드 = post-images 버킷).
--      나머지 줄은 운영 정의(md5 3eaecd7e310f0d02151619fe19bf0594, 2026-11-30 조회) 그대로.
-- 함수 본문에는 비 ASCII 주석을 넣지 않는다 (운영 적용 도구가 멈춤).
-- 롤백: docs/audit/lounge-pawn-banner-2026-11-30/rollback-image-url-wide.sql

alter table public.feed_ad_creatives add column if not exists image_url_wide text;
alter table public.feed_ad_request_creatives add column if not exists image_url_wide text;

comment on column public.feed_ad_creatives.image_url_wide is 'Lounge feed banner wide creative (3.6:1). image_url = mobile creative (2:1) for community domain.';
comment on column public.feed_ad_request_creatives.image_url_wide is 'Lounge feed banner wide creative (3.6:1) requested by member.';

create or replace function public.community_post_image_unreferenced_excluding_posts(p_names text[], p_exclude_post_ids uuid[])
returns table (name text)
language sql
stable
security definer
set search_path = public
as $fn$
  with cand as (
    select n as name,
           regexp_replace(regexp_replace(n, '^.*/', ''), '\.[A-Za-z0-9]+$', '') as stem
    from unnest(coalesce(p_names, '{}'::text[])) as n
  ),
  ex as (
    select coalesce(p_exclude_post_ids, '{}'::uuid[]) as ids
  ),
  refs as materialized (
      select image_url::text as t from public.ads
      union all select mobile_image_url::text as t from public.ads
      union all select body::text as t from public.app_notices
      union all select hero_image_url::text as t from public.app_notices
      union all select body::text as t from public.chat_messages
      union all select metadata::text as t from public.chat_messages
      union all select content::text as t from public.comments
      union all select content::text as t from public.community_comments
      union all select content::text as t from public.community_messenger_messages
      union all select metadata::text as t from public.community_messenger_messages
      union all select avatar_url::text as t from public.community_messenger_room_profiles
      union all select avatar_url::text as t from public.community_messenger_rooms
      union all select thumbnail_url::text as t from public.community_operator_import_inbox
      union all select image_url::text as t from public.community_post_images, ex where post_id <> all(ex.ids)
      union all select content::text as t from public.community_post_revisions, ex where post_id <> all(ex.ids)
      union all select content_blocks::text as t from public.community_post_revisions, ex where post_id <> all(ex.ids)
      union all select content::text as t from public.community_posts, ex where id <> all(ex.ids)
      union all select content_blocks::text as t from public.community_posts, ex where id <> all(ex.ids)
      union all select display_author_avatar_url::text as t from public.community_posts, ex where id <> all(ex.ids)
      union all select images::text as t from public.community_posts, ex where id <> all(ex.ids)
      union all select thumbnail_url::text as t from public.community_posts, ex where id <> all(ex.ids)
      union all select image_url::text as t from public.dibay_item_images
      union all select thumbnail_url::text as t from public.dibay_items
      union all select image_url::text as t from public.feed_ad_creatives
      union all select image_url::text as t from public.feed_ad_request_creatives
      union all select image_url_wide::text as t from public.feed_ad_creatives
      union all select image_url_wide::text as t from public.feed_ad_request_creatives
      union all select body::text as t from public.group_messages
      union all select metadata::text as t from public.group_messages
      union all select body_backup::text as t from public.moderation_audit_messages
      union all select metadata_backup::text as t from public.moderation_audit_messages
      union all select cover_image_url::text as t from public.moims
      union all select images::text as t from public.moim_posts
      union all select images::text as t from public.moim_schedules
      union all select url::text as t from public.moim_album_items
      union all select avatar_url::text as t from public.moim_members
      union all select avatar_url::text as t from public.moim_member_profile_history
      union all select display_payload::text as t from public.notification_events
      union all select image_url::text as t from public.notifications
      union all select body::text as t from public.notifications
      union all select thumbnail_url::text as t from public.open_chat_rooms
      union all select content::text as t from public.philife_comments
      union all select content::text as t from public.philife_posts, ex where id <> all(ex.ids)
      union all select images::text as t from public.philife_posts, ex where id <> all(ex.ids)
      union all select thumbnail_url::text as t from public.philife_posts, ex where id <> all(ex.ids)
      union all select attachment_urls::text as t from public.platform_admin_inquiries
      union all select content::text as t from public.post_comments
      union all select url::text as t from public.post_images
      union all select content::text as t from public.posts
      union all select images::text as t from public.posts
      union all select thumbnail_url::text as t from public.posts
      union all select content::text as t from public.product_chat_messages
      union all select image_url::text as t from public.product_chat_messages
      union all select avatar_url::text as t from public.profiles
      union all select images_json::text as t from public.store_notices
      union all select image_urls::text as t from public.store_reviews
      union all select content::text as t from public.store_reviews
      union all select body::text as t from public.support_messages
      union all select image_urls::text as t from public.trade_showcase_items
  ),
  found as materialized (
    select distinct m[1] as stem
    from refs r,
         lateral regexp_matches(r.t, '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'g') m
    where r.t is not null
  ),
  rest as materialized (
    select c.name, c.stem
    from cand c
    where length(c.stem) >= 32
      and not exists (select 1 from found f where f.stem = c.stem)
  )
  select x.name
  from rest x
  where not exists (select 1 from refs r where r.t is not null and position(x.stem in r.t) > 0);
$fn$;

revoke all on function public.community_post_image_unreferenced_excluding_posts(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.community_post_image_unreferenced_excluding_posts(text[], uuid[]) to service_role;
