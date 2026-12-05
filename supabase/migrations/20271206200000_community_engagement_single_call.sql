-- 라운지 공감·댓글 쓰기 — 요청 안 확인을 DB 함수 1번으로 (2026-12-06 · Owner 「1·2·3번 구현 승인」 · 회원별 한도 없음 — Owner 범위 변경)
--
-- ① community_post_like_set: 공감 라우트(POST /api/community/posts/[postId]/like)가 요청 안에서 하던
--    글 찾기(id → 옛 id) · 공개/작성자 판정 · 두 사람 차단 · 내 공감 행 읽기 · 넣기/지우기 · 공감 수 읽기 (예전 5~7번)를 한 트랜잭션 1번으로.
--    판정은 지금 코드와 같다:
--      글 찾기 = `resolveCommunityPostGateRow`(lib/community-feed/queries.ts): id 로, 없으면 source_legacy_post_id 로 ·
--               둘 다 is_hidden = false AND status <> 'deleted' · uuid 가 아니면 없음.
--      공개 = `isCommunityPostPubliclyVisible`(lib/community-engine/visibility.ts) 또는 작성자 본인 · 작성자 없음 = not_found.
--      차단 = `fetchBlockedPairFromSb`(user_social_relations · relation_type = 'blocked' · is_active 가 false 가 아님 · 양방향 · 본인 제외).
--      liked = p_liked, 없으면(구 클라이언트) 지금 상태의 반대(토글) · 이미 원하는 상태면 쓰기 없음.
--      넣기 = 가입 확인(p_allow_insert)을 통과했을 때만 — 아니면 쓰기 없이 'registration_required' 를 돌려주고 라우트가 기존 가입 응답을 낸다.
--      동시 요청으로 이미 있는 공감(UNIQUE)은 성공으로 본다(기존 23505 처리와 같음) · 새로 넣었을 때만 like_id(알림용).
--      공감 수 = community_posts.display_like_count (기존 응답과 같은 칸, 트리거 반영 뒤).
-- ② community_comment_guard: 댓글 쓰기 라우트가 요청 안에서 하던 글 찾기 · 차단 목록 · 내 마지막 댓글 시각(간격 설정이 있을 때)을 1번으로.
--    차단 목록 = `fetchBlockedAuthorIdsForViewerSb`(lib/social/user-block-ssot.ts)와 같은 조건 · 마지막 댓글 = `getLatestCommentTimeForUser` 와 같은 정렬.
--    판정(404·403·429)은 라우트가 지금 순서 그대로 한다. 읽기만.
--
-- 함수가 아직 없는 DB 에서는 라우트가 예전 경로로 돈다(배포 순서 무관).
-- 권한: SECURITY INVOKER · service_role 전용 (get_member_badge_facts 와 같은 방식).
-- 색인: 새 조회 모양 없음 — community_post_likes (post_id, user_id) UNIQUE · community_posts source_legacy_post_id UNIQUE ·
--       user_social_relations owner/target 색인 (운영 2026-12-06 확인).

create or replace function public.community_post_like_set(
  p_user uuid,
  p_post text,
  p_liked boolean default null,
  p_allow_insert boolean default false
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_raw uuid;
  v_post_id uuid;
  v_author uuid;
  v_status text;
  v_is_deleted boolean;
  v_is_hidden boolean;
  v_visible boolean;
  v_existing uuid;
  v_exists boolean;
  v_liked boolean;
  v_new_like uuid;
  v_count integer;
begin
  if p_user is null or p_post is null or btrim(p_post) = '' then
    return jsonb_build_object('ok', false, 'error_code', 'post_not_found');
  end if;
  begin
    v_raw := btrim(p_post)::uuid;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'error_code', 'post_not_found');
  end;

  select p.id, p.user_id, p.status, p.is_deleted, p.is_hidden
    into v_post_id, v_author, v_status, v_is_deleted, v_is_hidden
  from public.community_posts p
  where p.id = v_raw and p.is_hidden = false and p.status <> 'deleted';

  if v_post_id is null then
    select p.id, p.user_id, p.status, p.is_deleted, p.is_hidden
      into v_post_id, v_author, v_status, v_is_deleted, v_is_hidden
    from public.community_posts p
    where p.source_legacy_post_id = v_raw and p.is_hidden = false and p.status <> 'deleted';
  end if;

  if v_post_id is null then
    return jsonb_build_object('ok', false, 'error_code', 'post_not_found');
  end if;

  if v_author is null then
    return jsonb_build_object('ok', false, 'error_code', 'not_found', 'post_id', v_post_id);
  end if;

  v_visible := case
    when lower(btrim(coalesce(v_status, ''))) in ('deleted', 'hidden') then false
    when lower(btrim(coalesce(v_status, ''))) = 'active' then true
    when lower(btrim(coalesce(v_status, ''))) <> '' then false
    else (v_is_deleted is distinct from true and v_is_hidden is distinct from true)
  end;
  if not v_visible and v_author <> p_user then
    return jsonb_build_object('ok', false, 'error_code', 'not_found', 'post_id', v_post_id);
  end if;

  if v_author <> p_user and exists (
    select 1
    from public.user_social_relations r
    where r.relation_type = 'blocked'
      and r.is_active is distinct from false
      and (
        (r.owner_user_id = p_user and r.target_user_id = v_author)
        or (r.owner_user_id = v_author and r.target_user_id = p_user)
      )
  ) then
    return jsonb_build_object('ok', false, 'error_code', 'community_like_blocked_relation', 'post_id', v_post_id);
  end if;

  select l.id into v_existing
  from public.community_post_likes l
  where l.post_id = v_post_id and l.user_id = p_user;
  v_exists := v_existing is not null;
  v_liked := coalesce(p_liked, not v_exists);

  if v_liked = v_exists then
    null; -- 이미 원하는 상태 — 변경 없음
  elsif not v_liked then
    delete from public.community_post_likes l
    where l.post_id = v_post_id and l.user_id = p_user;
  else
    if not coalesce(p_allow_insert, false) then
      return jsonb_build_object(
        'ok', false,
        'error_code', 'registration_required',
        'post_id', v_post_id,
        'author_id', v_author
      );
    end if;
    insert into public.community_post_likes (post_id, user_id)
    values (v_post_id, p_user)
    on conflict (post_id, user_id) do nothing
    returning id into v_new_like;
  end if;

  select p.display_like_count into v_count
  from public.community_posts p
  where p.id = v_post_id;

  return jsonb_build_object(
    'ok', true,
    'post_id', v_post_id,
    'author_id', v_author,
    'liked', v_liked,
    'like_id', v_new_like,
    'like_count', coalesce(v_count, 0)
  );
end;
$$;

revoke all on function public.community_post_like_set(uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.community_post_like_set(uuid, text, boolean, boolean) to service_role;

create or replace function public.community_comment_guard(
  p_user uuid,
  p_post text,
  p_need_latest_comment boolean default false
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_raw uuid;
  v_row record;
  v_found boolean := false;
  v_blocked jsonb;
  v_latest timestamptz;
begin
  if p_user is null or p_post is null or btrim(p_post) = '' then
    return jsonb_build_object('found', false);
  end if;
  begin
    v_raw := btrim(p_post)::uuid;
  exception when invalid_text_representation then
    return jsonb_build_object('found', false);
  end;

  select p.id, p.user_id, p.is_deleted, p.status, p.is_hidden, p.is_question, p.topic_slug
    into v_row
  from public.community_posts p
  where p.id = v_raw and p.is_hidden = false and p.status <> 'deleted';
  v_found := found;

  if not v_found then
    select p.id, p.user_id, p.is_deleted, p.status, p.is_hidden, p.is_question, p.topic_slug
      into v_row
    from public.community_posts p
    where p.source_legacy_post_id = v_raw and p.is_hidden = false and p.status <> 'deleted';
    v_found := found;
  end if;

  if not v_found then
    return jsonb_build_object('found', false);
  end if;

  select coalesce(jsonb_agg(distinct b.uid), '[]'::jsonb) into v_blocked
  from (
    select r.target_user_id as uid
    from public.user_social_relations r
    where r.relation_type = 'blocked' and r.is_active is distinct from false and r.owner_user_id = p_user
    union
    select r.owner_user_id as uid
    from public.user_social_relations r
    where r.relation_type = 'blocked' and r.is_active is distinct from false and r.target_user_id = p_user
  ) b;

  if coalesce(p_need_latest_comment, false) then
    select c.created_at into v_latest
    from public.community_comments c
    where c.user_id = p_user
    order by c.created_at desc
    limit 1;
  end if;

  return jsonb_build_object(
    'found', true,
    'post', jsonb_build_object(
      'id', v_row.id,
      'user_id', v_row.user_id,
      'is_deleted', v_row.is_deleted,
      'status', v_row.status,
      'is_hidden', v_row.is_hidden,
      'is_question', v_row.is_question,
      'topic_slug', v_row.topic_slug
    ),
    'blocked_user_ids', v_blocked,
    'latest_comment_at', v_latest
  );
end;
$$;

revoke all on function public.community_comment_guard(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.community_comment_guard(uuid, text, boolean) to service_role;
