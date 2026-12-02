-- 정보 공유 어드민 3단계 — 댓글 수정 이력 표 + 관리자 댓글 수정 DB 함수
-- 설계: docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C4 · §5-4 「댓글」 시트 「댓글 수정(L2)」 ·
--       §6 3단계 「댓글 수정 이력 표 신설 — 운영 DB 승인 필요」
--
-- 1) community_comment_revisions — 관리자가 댓글 본문을 고칠 때마다 이전 본문·새 본문·수정한 관리자·사유를 남긴다.
--    게시글 수정 이력(community_post_revisions, 20270521120200)과 같은 모양: bigserial id · 대상 id(FK 없음 —
--    댓글을 영구 삭제해도 이력은 신고 증거로 남긴다) · RLS 켬 · anon/authenticated 권한 없음 · (대상, 시각 desc) 인덱스.
-- 2) admin_community_comment_edit — 본문 UPDATE 와 이력 INSERT 를 한 트랜잭션으로 묶는다 (이력 없는 수정 금지).
--    화면이 읽은 updated_at 과 지금 값이 다르면 아무것도 바꾸지 않고 conflict 를 돌려준다 (409 · 다른 관리자가 먼저 변경).
--    edited_at 은 건드리지 않는다 — 「수정됨」 표시는 작성자 본문 수정만 본다 (comment-mutations.server.ts 감사 L5).
--    service_role 만 실행 (어드민 API 가 서비스 키로 부른다).
-- 3) community_comments.deleted_at — 댓글 삭제 시각 (영구 삭제 「삭제 상태로 30일」 기준). 게시글 `community_posts_track_deleted_at` 과 같은 방식:
--    상태가 deleted(또는 is_deleted)가 되면 now()(이미 있으면 유지), 다른 상태로 바뀌면 null. 작성자 삭제(comment-mutations.server.ts)·
--    관리자 삭제 모두 같은 트리거라 앱 코드 변경 없음. 기존 삭제 행은 coalesce(moderated_at, updated_at, created_at) 로 채운다
--    (운영 2026-12-02 조회: 삭제 3행 모두 moderated_at 없음 = 작성자 삭제 → updated_at 기준). 운영 현재 트리거 2개(댓글 수·고정 해제)와 이름·칸 충돌 없음.

create table if not exists public.community_comment_revisions (
  id bigserial primary key,
  comment_id uuid not null,
  prev_content text,
  new_content text,
  editor_id uuid,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_community_comment_revisions_comment
  on public.community_comment_revisions (comment_id, created_at desc);

alter table public.community_comment_revisions enable row level security;
revoke all on table public.community_comment_revisions from anon, authenticated;
revoke all on sequence public.community_comment_revisions_id_seq from anon, authenticated;
grant select, insert on table public.community_comment_revisions to service_role;
grant usage, select on sequence public.community_comment_revisions_id_seq to service_role;

create or replace function public.admin_community_comment_edit(
  p_comment_id uuid,
  p_expected_updated_at timestamptz,
  p_content text,
  p_editor_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.community_comments%rowtype;
  v_content text := btrim(coalesce(p_content, ''));
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  v_updated_at timestamptz;
  v_revision_id bigint;
begin
  if p_comment_id is null or p_editor_id is null then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;
  if p_expected_updated_at is null then
    return jsonb_build_object('ok', false, 'error', 'expected_updated_at_required');
  end if;
  if v_content = '' then
    return jsonb_build_object('ok', false, 'error', 'content_required');
  end if;
  -- 사유 최소 길이 = COMMUNITY_ADMIN_REASON_MIN_LENGTH(2) 와 같은 기준
  if char_length(v_reason) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;

  select * into v_row
    from public.community_comments
   where id = p_comment_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_row.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'updated_at', v_row.updated_at);
  end if;

  if v_row.content is not distinct from v_content then
    return jsonb_build_object(
      'ok', true,
      'unchanged', true,
      'comment_id', v_row.id,
      'post_id', v_row.post_id,
      'user_id', v_row.user_id,
      'updated_at', v_row.updated_at
    );
  end if;

  update public.community_comments
     set content = v_content,
         updated_at = now()
   where id = p_comment_id
  returning updated_at into v_updated_at;

  insert into public.community_comment_revisions (comment_id, prev_content, new_content, editor_id, reason)
  values (p_comment_id, v_row.content, v_content, p_editor_id, v_reason)
  returning id into v_revision_id;

  return jsonb_build_object(
    'ok', true,
    'comment_id', v_row.id,
    'post_id', v_row.post_id,
    'user_id', v_row.user_id,
    'prev_content', v_row.content,
    'content', v_content,
    'updated_at', v_updated_at,
    'revision_id', v_revision_id
  );
end;
$$;

revoke all on function public.admin_community_comment_edit(uuid, timestamptz, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_community_comment_edit(uuid, timestamptz, text, uuid, text) to service_role;

-- 3) 댓글 삭제 시각
alter table public.community_comments add column if not exists deleted_at timestamptz;

-- 기존 삭제 행 채우기 (트리거 만들기 전 — 이 UPDATE 는 status·is_hidden·is_deleted 를 바꾸지 않아 기존 트리거도 돌지 않는다)
update public.community_comments
   set deleted_at = coalesce(moderated_at, updated_at, created_at)
 where (status = 'deleted' or coalesce(is_deleted, false))
   and deleted_at is null;

create or replace function public.community_comments_track_deleted_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'deleted' or coalesce(new.is_deleted, false) then
    if new.deleted_at is null then
      new.deleted_at := now();
    end if;
  else
    new.deleted_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_community_comments_track_deleted_at on public.community_comments;
create trigger trg_community_comments_track_deleted_at
  before insert or update of status, is_deleted on public.community_comments
  for each row execute function public.community_comments_track_deleted_at();
