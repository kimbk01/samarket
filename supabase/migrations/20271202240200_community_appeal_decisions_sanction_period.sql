-- 정보 공유 어드민 4단계 — 이의신청 판정 기록·판정 함수 + 활동 제한 기간 변경
-- 설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C9·C10 · §5-3 S1 · §5-4 「이의신청」「활동 제한·경고」 ·
-- §6 4단계 「이의신청 판정 기록 칸 — DB 승인 필요」 · 시안 §4-3.
--
-- 이의신청 = 고객지원 문의(support_cases) 중 이의신청 분류(`lib/support/support-community-filter.ts` supportAppealOrFilter):
--   reference_type = 'COMMUNITY_SANCTION'  또는  (reference_type in ('COMMUNITY_POST','COMMUNITY_COMMENT') and category <> 'REPORT')
-- 새 원장은 「판정 기록」 하나만 둔다 (문의·제재·글은 기존 표 그대로).
--
-- 1) 표 community_appeal_decisions — 문의 1건당 판정 1건(unique). 서비스 역할만(RLS 켬·정책 없음).
-- 2) admin_decide_community_appeal — 한 트랜잭션: 문의 잠금 → 이미 판정이면 conflict → 연결 제재·글·댓글 확인 →
--    인정이면 유효한 제재 해제(기존 admin_revoke_community_sanction 재사용) + 숨긴 글·댓글 다시 공개(본인 것만) → 판정 기록 →
--    관리자 답변(선택 p_reply — 공개 답변으로 기록) → 문의 종료(고객지원 「처리 완료」와 같은 칸·전이, 대기열 알림만 없음) → 결과.
--    감사 기록·회원 알림(「판정 결과」 1건 — 해제·다시 공개·답변을 본문에 합침)은 커밋 뒤 웹이 한다.
-- 3) admin_community_appeals_page — 탭(판정 대기·인정·기각·전체) 건수 + 한 페이지 id (화면·대시보드·지표의 단일 정의).
--    판정 대기 = 판정 기록 없음 + 문의가 닫히지 않음(RESOLVED·ARCHIVED 아님). 판정 없이 닫힌 이의신청은 「전체」에만.
-- 4) admin_change_community_sanction_period — 유효한 활동 제한의 종료 시각 변경(연장·단축). 화면이 본 종료 시각과 다르면 conflict.

-- ─────────────────────────────────────────────── 1) 판정 기록
create table if not exists public.community_appeal_decisions (
  id uuid primary key default gen_random_uuid(),
  support_case_id uuid not null unique references public.support_cases(id) on delete cascade,
  decision text not null check (decision in ('accepted', 'rejected')),
  reason text not null check (length(trim(reason)) >= 2),
  decided_by uuid not null,
  decided_at timestamptz not null default now(),
  sanction_id uuid null references public.sanctions(id) on delete set null,
  post_id uuid null,
  comment_id uuid null,
  sanction_revoked boolean not null default false,
  post_restored boolean not null default false,
  comment_restored boolean not null default false
);

comment on table public.community_appeal_decisions is
  '정보 공유 이의신청 판정 기록 (문의 1건 = 판정 1건). 쓰기는 admin_decide_community_appeal 만.';

create index if not exists idx_community_appeal_decisions_decided_at
  on public.community_appeal_decisions (decided_at desc);

alter table public.community_appeal_decisions enable row level security;
revoke all on table public.community_appeal_decisions from public, anon, authenticated;
grant select, insert on table public.community_appeal_decisions to service_role;

-- ─────────────────────────────────────────────── 2) 판정 함수
create or replace function public.admin_decide_community_appeal(
  p_case_id uuid,
  p_decision text,          -- 'accepted' | 'rejected'
  p_reason text,
  p_actor_id uuid,
  p_reply text default null -- 회원에게 보일 관리자 답변(선택) — 같은 트랜잭션에서 문의에 공개 답변으로 기록
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case record;
  v_dec record;
  v_sanction record;
  v_rep record;
  v_ref uuid;
  v_sanction_id uuid;
  v_sanction_kind text;
  v_sanction_restriction text;
  v_sanction_live boolean := false;
  v_post_id uuid;
  v_comment_id uuid;
  v_comment_post_id uuid;
  v_rev jsonb;
  v_revoked boolean := false;
  v_post_restored boolean := false;
  v_comment_restored boolean := false;
  v_id uuid;
  v_reason text;
  v_reply text;
  v_reply_id uuid;
  v_now timestamptz;
  v_closed boolean := false;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_case_id is null or p_actor_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;
  if p_decision not in ('accepted', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'invalid_decision');
  end if;
  v_reason := left(trim(coalesce(p_reason, '')), 1000);
  if length(v_reason) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;

  v_reply := nullif(left(trim(coalesce(p_reply, '')), 8000), '');  -- SUPPORT_MESSAGE_BODY_MAX(8000) 와 같은 상한

  select id, public_case_no, requester_user_id, category, reference_type, reference_id, status
    into v_case
    from public.support_cases
   where id = p_case_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- 이의신청 분류 (supportAppealOrFilter 와 같은 식)
  -- null 은 이의신청 아님 (PostgREST 식에서 null 이 빠지는 것과 같게)
  if not coalesce(
    v_case.reference_type = 'COMMUNITY_SANCTION'
    or (v_case.reference_type in ('COMMUNITY_POST', 'COMMUNITY_COMMENT') and v_case.category <> 'REPORT'),
    false
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_appeal');
  end if;

  select decision, decided_at, decided_by into v_dec
    from public.community_appeal_decisions
   where support_case_id = p_case_id;
  if found then
    return jsonb_build_object('ok', false, 'error', 'conflict',
      'decision', v_dec.decision, 'decided_at', v_dec.decided_at, 'decided_by', v_dec.decided_by);
  end if;

  -- 닫힌 문의(RESOLVED·ARCHIVED)에는 답변을 받지 않는다 — 고객지원 규칙(`support_append_message` 가 닫힌 문의 공개 답변 거부)과 같다.
  -- 판정은 할 수 있고, 답변을 함께 보내면 무시하지 않고 거부한다(아무것도 바꾸기 전에).
  if v_reply is not null and v_case.status in ('RESOLVED', 'ARCHIVED') then
    return jsonb_build_object('ok', false, 'error', 'reply_case_closed');
  end if;

  if coalesce(v_case.reference_id, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_reference');
  end if;
  v_ref := v_case.reference_id::uuid;

  -- 연결 대상: 제재(+ 그 제재를 만든 신고의 글·댓글) / 글 / 댓글 — 문의한 회원 본인 것만
  if v_case.reference_type = 'COMMUNITY_SANCTION' then
    select id, user_id, sanction_type, restriction, end_at, revoked_at, source_report_id, source_report_kind
      into v_sanction
      from public.sanctions
     where id = v_ref and scope = 'community'
     for update;
    if found and v_sanction.user_id = v_case.requester_user_id then
      v_sanction_id := v_sanction.id;
      v_sanction_kind := v_sanction.sanction_type;
      v_sanction_restriction := v_sanction.restriction;
      v_sanction_live := v_sanction.revoked_at is null and (v_sanction.end_at is null or v_sanction.end_at > now());
      if v_sanction.source_report_kind = 'community_report' and v_sanction.source_report_id is not null then
        select target_type, target_id into v_rep
          from public.community_reports
         where id = v_sanction.source_report_id;
        if found and coalesce(v_rep.target_id, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          if v_rep.target_type = 'post' then
            v_post_id := v_rep.target_id::uuid;
          elsif v_rep.target_type = 'comment' then
            v_comment_id := v_rep.target_id::uuid;
          end if;
        end if;
      end if;
    end if;
  elsif v_case.reference_type = 'COMMUNITY_POST' then
    v_post_id := v_ref;
  else
    v_comment_id := v_ref;
  end if;

  if v_post_id is not null then
    perform 1 from public.community_posts where id = v_post_id and user_id = v_case.requester_user_id;
    if not found then v_post_id := null; end if;
  end if;
  if v_comment_id is not null then
    select post_id into v_comment_post_id
      from public.community_comments
     where id = v_comment_id and user_id = v_case.requester_user_id;
    if not found then
      v_comment_id := null;
      v_comment_post_id := null;
    end if;
  end if;

  if p_decision = 'accepted' then
    -- 유효한 제재(해제 안 됨·기간 안 끝남)만 해제 — 기존 해제 함수 그대로
    if v_sanction_id is not null and v_sanction_live then
      v_rev := public.admin_revoke_community_sanction(v_sanction_id, p_actor_id, v_reason);
      if coalesce((v_rev ->> 'ok')::boolean, false) then
        v_revoked := true;
      elsif coalesce(v_rev ->> 'error', '') <> 'not_active' then
        raise exception 'revoke_failed:%', coalesce(v_rev ->> 'error', 'unknown') using errcode = 'P0001';
      end if;
    end if;

    -- 숨긴 글 다시 공개 (관리자 화면 「다시 공개」와 같은 칸)
    if v_post_id is not null then
      update public.community_posts
         set status = 'active',
             moderated_by = p_actor_id,
             moderated_at = now(),
             moderation_reason = v_reason,
             updated_at = now()
       where id = v_post_id and status = 'hidden';
      v_post_restored := found;
    end if;

    -- 숨긴 댓글 다시 공개 (관리자 댓글 상태 변경과 같은 칸)
    if v_comment_id is not null then
      update public.community_comments
         set status = 'active',
             is_hidden = false,
             is_deleted = false,
             moderated_by = p_actor_id,
             moderated_at = now(),
             moderation_reason = v_reason,
             updated_at = now()
       where id = v_comment_id and status = 'hidden';
      v_comment_restored := found;
    end if;
  end if;

  insert into public.community_appeal_decisions
    (support_case_id, decision, reason, decided_by, sanction_id, post_id, comment_id,
     sanction_revoked, post_restored, comment_restored)
  values
    (p_case_id, p_decision, v_reason, p_actor_id, v_sanction_id, v_post_id, v_comment_id,
     v_revoked, v_post_restored, v_comment_restored)
  returning id into v_id;

  v_now := clock_timestamp();

  -- 관리자 답변(선택) — 기존 관리자 답변(`support_append_message` ADMIN·PUBLIC)과 같은 표·칸·문의 갱신을 같은 트랜잭션에서.
  -- 여기 오는 답변은 열린 문의 것뿐이다(닫힌 문의 답변은 위에서 reply_case_closed). 그 함수 대신 직접 쓰는 이유: 같은 잠금·트랜잭션
  -- 안에서 판정 기록 뒤에 남기려는 것 — 판정이 conflict(409)면 위에서 이미 끝나 답변도 없다.
  -- 답변 알림(support_admin_replied)은 따로 만들지 않는다 — 회원 알림은 웹이 보내는 「판정 결과」 1건(답변 등록 포함).
  if v_reply is not null then
    insert into public.support_messages (case_id, sender_type, sender_user_id, sender_admin_id, message_type, body, created_at)
    values (p_case_id, 'ADMIN', null, p_actor_id, 'PUBLIC', v_reply, v_now)
    returning id into v_reply_id;
    update public.support_cases
       set requester_unread_count = requester_unread_count + 1,
           first_admin_response_at = coalesce(first_admin_response_at, v_now),
           last_message_at = greatest(last_message_at, v_now),
           updated_at = v_now
     where id = p_case_id;
  end if;

  -- 판정 = 이의신청 문의 종료 (재감사 중간 1·2) — 고객지원 「처리 완료」(`support_transition_case` 'admin_resolve', 운영 정의
  -- 2026-12-02 확인)와 같은 칸·같은 전이 규칙: 열린 문의만 status 'RESOLVED' · resolved_at · updated_at · admin_unread_count 0 ·
  -- 열린 세션 닫기 · 상태 사건 · 관리자 할 일(답장·배정 알림) 읽음. 이미 닫힌 문의는 그대로.
  -- 그 함수를 부르지 않는 이유: 알림을 끄는 인자가 없고 `admin_notification_outbox` 에 「처리 완료」 회원 알림을 넣는다 —
  -- 이 경로의 회원 알림은 「판정 결과」 하나만(Owner 결정 2026-12-02) 이라 대기열 행만 넣지 않는다.
  if v_case.status not in ('RESOLVED', 'ARCHIVED') then
    update public.support_cases
       set status = 'RESOLVED', resolved_at = v_now, updated_at = v_now, admin_unread_count = 0
     where id = p_case_id;
    update public.support_sessions set closed_at = v_now, last_seen_at = v_now
     where case_id = p_case_id and closed_at is null;
    insert into public.support_case_events (case_id, event_type, actor_user_id, payload)
    values (p_case_id, 'status_changed', p_actor_id,
            jsonb_build_object('status', 'RESOLVED', 'via', 'community_appeal', 'appeal_decision_id', v_id));
    update public.admin_notifications
       set read_at = v_now
     where work_ref_table = 'support_cases'
       and work_ref_id = p_case_id::text
       and kind in ('support_customer_replied', 'support_case_assigned')
       and read_at is null;
    v_closed := true;
  end if;

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'case_closed', v_closed,
    'reply_message_id', v_reply_id,
    'public_case_no', v_case.public_case_no,
    'decision', p_decision,
    'requester_user_id', v_case.requester_user_id,
    'reference_type', v_case.reference_type,
    'reference_id', v_case.reference_id,
    'sanction_id', v_sanction_id,
    'sanction_kind', v_sanction_kind,
    'sanction_restriction', v_sanction_restriction,
    'sanction_revoked', v_revoked,
    'post_id', v_post_id,
    'post_restored', v_post_restored,
    'comment_id', v_comment_id,
    'comment_post_id', v_comment_post_id,
    'comment_restored', v_comment_restored
  );
end;
$$;

revoke all on function public.admin_decide_community_appeal(uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_decide_community_appeal(uuid, text, text, uuid, text) to service_role;

-- ─────────────────────────────────────────────── 3) 목록 페이지 (탭 건수 + id)
create or replace function public.admin_community_appeals_page(
  p_tab text,               -- 'pending' | 'accepted' | 'rejected' | 'all'
  p_limit integer,
  p_offset integer,
  p_from timestamptz default null,  -- 접수 시각(created_at) >= p_from (PHT 날짜 → UTC, 다른 정보 공유 목록과 같은 기간 줄)
  p_to timestamptz default null     -- 접수 시각 <  p_to
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_counts jsonb;
  v_ids jsonb;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_tab not in ('pending', 'accepted', 'rejected', 'all') then
    return jsonb_build_object('ok', false, 'error', 'invalid_tab');
  end if;

  with appeals as (
    select c.id, c.created_at, d.decision, coalesce(c.status in ('RESOLVED', 'ARCHIVED'), false) as closed
      from public.support_cases c
      left join public.community_appeal_decisions d on d.support_case_id = c.id
     where (c.reference_type = 'COMMUNITY_SANCTION'
        or (c.reference_type in ('COMMUNITY_POST', 'COMMUNITY_COMMENT') and c.category <> 'REPORT'))
       and (p_from is null or c.created_at >= p_from)
       and (p_to is null or c.created_at < p_to)
  )
  select jsonb_build_object(
           'pending', count(*) filter (where decision is null and not closed),
           'accepted', count(*) filter (where decision = 'accepted'),
           'rejected', count(*) filter (where decision = 'rejected'),
           'all', count(*)
         ),
         coalesce((
           select jsonb_agg(p.id order by p.created_at desc, p.id desc)
             from (
               select a2.id, a2.created_at
                 from appeals a2
                where p_tab = 'all'
                   or (p_tab = 'pending' and a2.decision is null and not a2.closed)
                   or a2.decision = p_tab
                order by a2.created_at desc, a2.id desc
                limit v_limit offset v_offset
             ) p
         ), '[]'::jsonb)
    into v_counts, v_ids
    from appeals;

  return jsonb_build_object('ok', true, 'counts', v_counts, 'total', (v_counts ->> p_tab)::integer, 'ids', v_ids);
end;
$$;

revoke all on function public.admin_community_appeals_page(text, integer, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_community_appeals_page(text, integer, integer, timestamptz, timestamptz) to service_role;

-- ─────────────────────────────────────────────── 4) 활동 제한 기간 변경
-- 새 종료 = 시작 시각 + p_days 일 (null = 영구). 새 종료가 지금보다 앞이면 end_in_past (해제는 「제한 해제」로).
-- p_expected_end_at = 화면이 본 종료 시각(영구면 null) — 다르면 conflict.
create or replace function public.admin_change_community_sanction_period(
  p_sanction_id uuid,
  p_days integer,
  p_expected_end_at timestamptz,
  p_actor_id uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_end timestamptz;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_sanction_id is null or p_actor_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;
  if coalesce(length(trim(p_reason)), 0) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if p_days is not null and p_days < 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid_days');
  end if;

  select id, user_id, sanction_type, restriction, start_at, end_at, revoked_at
    into v_row
    from public.sanctions
   where id = p_sanction_id and scope = 'community'
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_row.sanction_type <> 'community_restriction' then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;
  if v_row.revoked_at is not null or (v_row.end_at is not null and v_row.end_at <= now()) then
    return jsonb_build_object('ok', false, 'error', 'not_active');
  end if;
  -- 운영 end_at 은 마이크로초, 화면·JS 는 밀리초까지만 다룬다 — 양쪽을 밀리초로 잘라 비교 (support_transition_case 와 같은 방식)
  if date_trunc('milliseconds', v_row.end_at) is distinct from date_trunc('milliseconds', p_expected_end_at) then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'end_at', v_row.end_at);
  end if;

  v_end := case when p_days is null then null else coalesce(v_row.start_at, now()) + make_interval(days => p_days) end;
  if v_end is not null and v_end <= now() then
    return jsonb_build_object('ok', false, 'error', 'end_in_past');
  end if;
  if v_end is not distinct from v_row.end_at then
    return jsonb_build_object('ok', false, 'error', 'no_change');
  end if;

  update public.sanctions set end_at = v_end where id = p_sanction_id;

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'user_id', v_row.user_id,
    'restriction', v_row.restriction,
    'start_at', v_row.start_at,
    'before_end_at', v_row.end_at,
    'end_at', v_end
  );
end;
$$;

revoke all on function public.admin_change_community_sanction_period(uuid, integer, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_change_community_sanction_period(uuid, integer, timestamptz, uuid, text) to service_role;
