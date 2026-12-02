-- 정보 공유 어드민 3단계 마무리 — 게시글 수정 이력에 사진·동네·질문 표시 · 고정 순서 한 번에 저장
-- 설계: docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C2 · C8 · §6 3단계 (Owner 2026-12-02 「3단계 시작 · 남은 부분 없이 끝까지」)
--
-- 1) community_post_revisions 에 images · location_id · region_label · is_question 칸 추가, 이력 트리거가 이 칸 변경도 기록.
--    지금 운영 트리거(community_posts_record_revision, BEFORE UPDATE)는 제목·본문·블록·주제가 바뀔 때만 이전 값을 남겨
--    관리자가 사진·동네·질문 표시만 고치면 「수정 이력」 탭에 나오지 않았다. 운영 현재 정의(2026-12-02 읽기 조회)에 조건·칸만 더한다.
-- 2) admin_set_community_pin_order — 고정 순서를 한 트랜잭션으로 저장. 고정 함수(admin_set_community_post_pin)와 같은 잠금 키로
--    순서를 바꾸는 동안 고정 추가·해제와 겹치지 않게 하고, 화면이 본 고정 묶음과 지금 묶음이 다르면 아무것도 바꾸지 않고 stale.

alter table public.community_post_revisions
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
       images, location_id, region_label, is_question)
    values
      (old.id, new.last_edited_by, coalesce(new.last_edited_role, 'system'),
       old.title, old.content, old.content_blocks, old.topic_id, old.topic_slug, new.last_edit_reason,
       old.images, old.location_id, old.region_label, old.is_question);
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
     set pin_rank = x.ord - 1
    from unnest(p_ids) with ordinality as x(id, ord)
   where c.id = x.id;

  return jsonb_build_object('ok', true, 'count', cardinality(p_ids));
end;
$$;

revoke all on function public.admin_set_community_pin_order(text, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.admin_set_community_pin_order(text, uuid, uuid[]) to service_role;
