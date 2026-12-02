-- 정보 공유 어드민 3단계 마무리 — 게시글 수정 이력에 사진·동네·질문 표시 · 고정 순서 한 번에 저장
-- 설계: docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C2 · C8 · §6 3단계 (Owner 2026-12-02 「3단계 시작 · 남은 부분 없이 끝까지」)
--
-- 1) community_post_revisions 에 images · location_id · region_label · is_question 칸 추가, 이력 트리거가 이 칸 변경도 기록.
--    지금 운영 트리거(community_posts_record_revision, BEFORE UPDATE)는 제목·본문·블록·주제가 바뀔 때만 이전 값을 남겨
--    관리자가 사진·동네·질문 표시만 고치면 「수정 이력」 탭에 나오지 않았다. 운영 현재 정의(2026-12-02 읽기 조회)에 조건·칸만 더한다.
-- 2) admin_set_community_pin_order — 고정 순서를 한 트랜잭션으로 저장. 고정 함수(admin_set_community_post_pin)와 같은 잠금 키로
--    순서를 바꾸는 동안 고정 추가·해제와 겹치지 않게 하고, 화면이 본 고정 묶음과 지금 묶음이 다르면 아무것도 바꾸지 않고 stale.
-- 3) admin_set_community_post_pin_checked — 이미 있는 글의 고정 범위·마감 변경(공지 편집기·게시글 상세 「고정 수정」)을
--    화면이 읽은 글 버전(updated_at)일 때만 저장하고 버전을 전진시킨다 (3단계 재감사 5·13). 기존 고정 함수와 같은 잠금·한도.
--    기존 admin_set_community_post_pin 은 그대로 둔다(배포 중 옛 코드 호환).
-- 4) community_post_image_unreferenced_excluding_posts — 사진 정리 「쓰는 곳」에 수정 이력 images 칸 1줄 추가
--    (이력에 남은 사진은 저장소에서 지우지 않는다 · 3단계 재감사 2). 나머지 줄은 운영 현재 정의(2026-12-02 읽기 조회,
--    20271201090000 과 같음) 그대로. 함수 본문에는 비 ASCII 주석을 넣지 않는다.

alter table public.community_post_revisions
  -- 이 칸들이 기록된 이력인지 (적용 전 이력 행은 false — 화면이 비어 있는 칸을 「변경」으로 보이지 않게)
  add column if not exists extra_fields_recorded boolean not null default false,
  add column if not exists images jsonb,
  add column if not exists location_id uuid,
  add column if not exists region_label text,
  add column if not exists is_question boolean;

create or replace function public.community_posts_record_revision()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if (old.title is distinct from new.title)
     or (old.content is distinct from new.content)
     or (old.content_blocks is distinct from new.content_blocks)
     or (old.topic_id is distinct from new.topic_id)
     or (old.images is distinct from new.images)
     or (old.location_id is distinct from new.location_id)
     or (old.region_label is distinct from new.region_label)
     or (old.is_question is distinct from new.is_question) then
    insert into public.community_post_revisions
      (post_id, editor_id, editor_role, title, content, content_blocks, topic_id, topic_slug, reason,
       images, location_id, region_label, is_question, extra_fields_recorded)
    values
      (old.id, new.last_edited_by, coalesce(new.last_edited_role, 'system'),
       old.title, old.content, old.content_blocks, old.topic_id, old.topic_slug, new.last_edit_reason,
       old.images, old.location_id, old.region_label, old.is_question, true);
    if new.last_edited_role = 'admin' then
      new.last_admin_edit_at := now();
    end if;
  end if;
  return new;
end;
$function$;

create or replace function public.admin_set_community_pin_order(
  p_scope text,
  p_topic_id uuid,
  p_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current uuid[];
  v_given uuid[];
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if coalesce(p_scope, '') not in ('feed', 'topic') then
    return jsonb_build_object('ok', false, 'error', 'invalid_scope');
  end if;
  if p_scope = 'topic' and p_topic_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_topic');
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;
  if cardinality(p_ids) <> (select count(distinct x) from unnest(p_ids) x) then
    return jsonb_build_object('ok', false, 'error', 'duplicate_ids');
  end if;

  perform pg_advisory_xact_lock(hashtext('community_post_pin'));

  -- 지금 고정 묶음 = 고정 함수의 한도 계산과 같은 조건 (활성 · 같은 범위 · 만료 전 · 주제면 같은 주제)
  select coalesce(array_agg(id order by id), '{}') into v_current
    from public.community_posts
   where pinned_at is not null and status = 'active' and pin_scope = p_scope
     and (pinned_until is null or pinned_until > now())
     and (p_scope = 'feed' or topic_id = p_topic_id);
  select coalesce(array_agg(x order by x), '{}') into v_given from unnest(p_ids) x;
  if v_current is distinct from v_given then
    return jsonb_build_object('ok', false, 'error', 'stale', 'current_ids', to_jsonb(v_current));
  end if;

  update public.community_posts c
     set pin_rank = x.ord - 1,
         -- 순서도 글 버전을 올린다 — 열려 있던 고정 수정·공지 편집이 옛 버전으로 순서를 덮어쓰지 못하게 (409)
         updated_at = now()
    from unnest(p_ids) with ordinality as x(id, ord)
   where c.id = x.id
     -- 순서가 실제로 바뀐 글만 (그대로인 글의 버전을 올려 다른 관리자의 편집을 막지 않게)
     and c.pin_rank is distinct from (x.ord - 1)::int;

  return jsonb_build_object('ok', true, 'count', cardinality(p_ids));
end;
$$;

revoke all on function public.admin_set_community_pin_order(text, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.admin_set_community_pin_order(text, uuid, uuid[]) to service_role;

create or replace function public.admin_set_community_post_pin_checked(
  p_post_id uuid,
  p_actor_id uuid,
  p_scope text,
  p_until timestamptz,
  p_rank integer,
  p_reason text,
  p_expected_updated_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_post record;
  v_count integer;
  v_limit integer;
  v_now timestamptz := clock_timestamp();
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if coalesce(p_scope, '') not in ('feed', 'topic') then
    return jsonb_build_object('ok', false, 'error', 'invalid_scope');
  end if;
  if p_until is not null and p_until <= now() then
    return jsonb_build_object('ok', false, 'error', 'invalid_until');
  end if;

  perform pg_advisory_xact_lock(hashtext('community_post_pin'));

  select id, status, topic_id, updated_at, pinned_at, pinned_until, pin_scope, pin_rank into v_post
    from public.community_posts where id = p_post_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_expected_updated_at is null or v_post.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'stale');
  end if;
  if v_post.status <> 'active' then return jsonb_build_object('ok', false, 'error', 'not_active'); end if;
  if p_scope = 'topic' and v_post.topic_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_topic');
  end if;

  v_limit := case when p_scope = 'feed' then 3 else 2 end;
  select count(*) into v_count
    from public.community_posts
   where pinned_at is not null
     and id <> p_post_id
     and status = 'active'
     and pin_scope = p_scope
     and (pinned_until is null or pinned_until > now())
     and (p_scope = 'feed' or topic_id = v_post.topic_id);
  if v_count >= v_limit then
    return jsonb_build_object('ok', false, 'error', 'pin_limit', 'limit', v_limit);
  end if;

  update public.community_posts
     set pinned_at = now(), pinned_until = p_until, pinned_by = p_actor_id,
         -- 같은 범위로 지금 고정 중이면 잠금 안에서 읽은 현재 순서를 유지 (잠금 밖에서 읽은 p_rank 로 순서 저장을 덮어쓰지 않음)
         pin_scope = p_scope,
         pin_rank = case
           when v_post.pinned_at is not null and v_post.pin_scope = p_scope
                and (v_post.pinned_until is null or v_post.pinned_until > now()) then coalesce(v_post.pin_rank, 0)
           else coalesce(p_rank, 0)
         end,
         pin_reason = left(coalesce(p_reason, ''), 500),
         updated_at = v_now
   where id = p_post_id;

  return jsonb_build_object('ok', true, 'limit', v_limit, 'count', v_count + 1, 'updated_at', v_now);
end; $$;

revoke all on function public.admin_set_community_post_pin_checked(uuid, uuid, text, timestamptz, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_set_community_post_pin_checked(uuid, uuid, text, timestamptz, integer, text, timestamptz) to service_role;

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
      union all select images::text as t from public.community_post_revisions, ex where post_id <> all(ex.ids)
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
