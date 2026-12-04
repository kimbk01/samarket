-- =============================================================================
-- 어드민 감사 마무리 R2 — G7 고객센터 이의제기 「받아들임 / 거절」 → 받아들이면 같은 트랜잭션에서 실제 해제
-- 설계: docs/audit/admin-full-audit-2026-12-03.md §15-1 (Owner 승인 권장안)
--
-- ※ 운영 적용은 Owner 「DB 적용 승인」 뒤에만 (AGENTS.md 개발 프로세스 2번). 파일만 추가한다.
-- ※ 적용 전에는 웹 API 가 503 `appeal_decision_unavailable` 로 멈추고 아무것도 쓰지 않는다.
--
-- 구성
--   1) 표 public.support_appeal_decisions — 문의 1건 = 판정 1건(case_id unique). FK 는 문의에만(참조 종류별 검증은 함수 안).
--      RLS 켬·정책 없음 → service_role 만 읽고 쓴다.
--   2) 함수 public.admin_decide_support_appeal(p_case_id, p_decision, p_reason, p_admin_id, p_ip, p_user_agent)
--      security definer · service_role 전용. 한 트랜잭션:
--        문의 잠금 → 참조 종류 확인(TRADE_SANCTION · ACCOUNT_MODERATION · MOIM_SANCTION, 아니면 not_appeal)
--        → 이미 판정이면 conflict(웹 409) → 받아들임이면 해제 → 판정 기록 → 문의 RESOLVED → 감사 기록.
--      거절 = 판정 기록 + 문의 RESOLVED + 감사 기록만.
--
-- 해제 경로 (받아들임 · 문의한 회원 본인 것 · 지금 유효한 조치만)
--   풀지 못하면 결과에 not_released_reason 을 담는다 (재감사 2026-12-04):
--     already_lifted              이미 풀렸거나 기간이 끝남 → released=false 로 받아들임 기록 · 문의 종료
--     not_requester_target        문의한 회원(모임 단위면 모임장)의 제재가 아님      ┐
--     superseded_by_later_action  그 뒤 다른 계정 조치가 있음 / 다른 조치로 묶여 있음  │ 제재가 아직 걸려 있음 → 판정 기록 없음 ·
--     level_not_releasable        이 경로로 풀 수 없는 종류(탈퇴 계정·삭제된 모임 등)  │ 문의 열린 채 · {ok:false, error:'not_releasable'} (웹 409)
--     unlinked                    연결된 제재를 찾지 못함                              ┘
--   TRADE_SANCTION      sanctions(scope='trade') → 기존 admin_revoke_trade_sanction 그대로 호출(해제 + 감사 기록).
--                       회원 알림(거래 제한 해제)은 기존 해제 라우트처럼 웹이 커밋 뒤 보낸다.
--   ACCOUNT_MODERATION  user_moderation_events(정지 suspend · 차단 ban) — 그 뒤 다른 계정 조치가 없고 지금 상태가 그 조치
--                       (suspended / blocked)일 때만. 회원 계정 복구(restore)와 같은 칸: profiles status='verified_user'
--                       · deleted_at·deletion_requested_at null + user_moderation_events 'restore' 행('[SUCCESS] ' 사유)
--                       + audit_logs 'moderation_restore'. 탈퇴 계정은 복구하지 않는다(기존 규칙).
--                       로그인 차단(Auth) 해제·세션 정리는 DB 밖이라 웹이 한다(차단이면 Auth 해제를 먼저 하고,
--                       이 함수가 실패하면 다시 차단 — 기존 차단 경로와 같은 보상 순서).
--   MOIM_SANCTION       target_kind='moim'           → 기존 moim_admin_sanction_revoke 그대로 호출(해제·상태 갱신·모임 기록·감사).
--                       target_kind='member'/'host'   → 새 해제 분기(기존 함수가 없음 · 같은 규칙):
--                         연결된 커뮤니티 이용 제한(sanctions, source_report_kind='moim', 같은 신고·같은 회원 최신 1건 —
--                         모임 제재 목록 뷰 moim_admin_sanction_rows_v 와 같은 연결)을 기존 admin_revoke_community_sanction 으로 해제
--                         + moim_sanctions revoked_at·revoked_by + moim__admin_log('admin_sanction_revoked') (모임 기록 + 감사).
--                       회원 알림은 웹이 커밋 뒤(모임 단위 = moim_sanction_released · 회원 이용 제한 = 커뮤니티 제한 해제 알림).
--
-- 적용 전 확인 (읽기 전용 · 따로 실행):
--   begin read only;
--   select to_regclass('public.support_appeal_decisions') as table_should_be_null;
--   select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and p.proname in ('admin_decide_support_appeal', 'admin_revoke_trade_sanction', 'admin_revoke_community_sanction',
--                        'moim_admin_sanction_revoke', 'moim__admin_log', 'support_transition_case');
--   -- 기대: admin_decide_support_appeal 없음 · 나머지 5개는 아래 서명으로 있음
--   --   admin_revoke_trade_sanction(uuid,uuid,text,text,text) · admin_revoke_community_sanction(uuid,uuid,text)
--   --   moim_admin_sanction_revoke(uuid,uuid,text) · moim__admin_log(uuid,uuid,text,uuid,text,jsonb,jsonb)
--   --   support_transition_case(uuid,text,uuid,timestamptz,uuid,uuid,text)
--   select table_name, column_name from information_schema.columns
--    where table_schema = 'public'
--      and ((table_name = 'support_cases' and column_name in ('id','requester_user_id','reference_type','reference_id','status','public_case_no'))
--        or (table_name = 'user_moderation_events' and column_name in ('id','user_id','actor_id','action','from_status','to_status','reason','created_at'))
--        or (table_name = 'profiles' and column_name in ('id','status','deleted_at','deletion_requested_at'))
--        or (table_name = 'moim_sanctions' and column_name in ('id','moim_id','target_kind','target_id','level','source_report_id','ends_at','revoked_at','revoked_by'))
--        or (table_name = 'sanctions' and column_name in ('id','user_id','scope','sanction_type','restriction','end_at','revoked_at','source_report_id','source_report_kind')))
--    order by 1, 2;   -- 기대: 6 + 8 + 4 + 9 + 9 = 36행
--   rollback;
--
-- 되돌리기 (판정 기록이 없을 때 · 이미 실행된 해제는 되돌리지 않는다 — 각 해제는 기존 해제 화면의 결과와 같다):
--   drop function if exists public.admin_decide_support_appeal(uuid, text, text, uuid, text, text);
--   drop table if exists public.support_appeal_decisions;
-- =============================================================================

begin;

-- 0) 의존 함수 확인 — 없으면 아무것도 만들지 않고 중단
do $guard$
begin
  if to_regprocedure('public.admin_revoke_trade_sanction(uuid,uuid,text,text,text)') is null
     or to_regprocedure('public.admin_revoke_community_sanction(uuid,uuid,text)') is null
     or to_regprocedure('public.moim_admin_sanction_revoke(uuid,uuid,text)') is null
     or to_regprocedure('public.moim__admin_log(uuid,uuid,text,uuid,text,jsonb,jsonb)') is null
     or to_regprocedure('public.support_transition_case(uuid,text,uuid,timestamptz,uuid,uuid,text)') is null then
    raise exception 'support_appeal_decisions: dependency function missing';
  end if;
end
$guard$;

-- 1) 판정 기록
create table if not exists public.support_appeal_decisions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null unique references public.support_cases(id) on delete cascade,
  reference_type text not null check (reference_type in ('TRADE_SANCTION', 'ACCOUNT_MODERATION', 'MOIM_SANCTION')),
  reference_id text not null,
  decision text not null check (decision in ('accept', 'reject')),
  reason text not null check (length(trim(reason)) >= 2),
  decided_by uuid not null,
  decided_at timestamptz not null default now()
);

comment on table public.support_appeal_decisions is
  '고객센터 이의제기 판정 기록 (거래 제한·계정 조치·모임 제재 · 문의 1건 = 판정 1건). 쓰기는 admin_decide_support_appeal 만.';

create index if not exists idx_support_appeal_decisions_decided_at
  on public.support_appeal_decisions (decided_at desc);

alter table public.support_appeal_decisions enable row level security;
revoke all on table public.support_appeal_decisions from public, anon, authenticated;
grant select, insert on table public.support_appeal_decisions to service_role;

-- 2) 판정 함수
create or replace function public.admin_decide_support_appeal(
  p_case_id uuid,
  p_decision text,            -- 'accept' | 'reject'
  p_reason text,
  p_admin_id uuid,
  p_ip text default null,
  p_user_agent text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case record;
  v_dec record;
  v_ref uuid;
  v_reason text;
  v_id uuid;
  v_released boolean := false;
  v_detail jsonb := '{}'::jsonb;
  v_rev jsonb;
  v_tr jsonb;
  -- trade
  v_ts record;
  -- account
  v_ev record;
  v_prof record;
  v_from text;
  v_log_id uuid;
  -- moim
  v_ms record;
  v_moim record;
  v_cs record;
  v_cs_revoked boolean := false;
  -- accepted but not lifted: already_lifted | not_requester_target | superseded_by_later_action | level_not_releasable | unlinked
  v_not_released text := null;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_case_id is null or p_admin_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;
  if p_decision is null or p_decision not in ('accept', 'reject') then
    return jsonb_build_object('ok', false, 'error', 'invalid_decision');
  end if;
  v_reason := left(trim(coalesce(p_reason, '')), 1000);
  if length(v_reason) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;

  select id, public_case_no, requester_user_id, reference_type, reference_id, status
    into v_case
    from public.support_cases
   where id = p_case_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if coalesce(v_case.reference_type, '') not in ('TRADE_SANCTION', 'ACCOUNT_MODERATION', 'MOIM_SANCTION') then
    return jsonb_build_object('ok', false, 'error', 'not_appeal');
  end if;

  select decision, decided_at, decided_by into v_dec
    from public.support_appeal_decisions
   where case_id = p_case_id;
  if found then
    return jsonb_build_object('ok', false, 'error', 'conflict',
      'decision', v_dec.decision, 'decided_at', v_dec.decided_at, 'decided_by', v_dec.decided_by);
  end if;

  if coalesce(v_case.reference_id, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_reference');
  end if;
  v_ref := v_case.reference_id::uuid;

  if p_decision = 'accept' then
    if v_case.reference_type = 'TRADE_SANCTION' then
      -- same lock order as the trade restriction screen: the sanction row only
      select id, user_id, sanction_type, restriction, end_at, revoked_at
        into v_ts
        from public.sanctions
       where id = v_ref and scope = 'trade'
       for update;
      if not found then
        v_not_released := 'unlinked';
      elsif v_ts.user_id is distinct from v_case.requester_user_id then
        v_not_released := 'not_requester_target';
      else
        v_detail := jsonb_build_object('user_id', v_ts.user_id, 'sanction_id', v_ts.id,
                                       'kind', v_ts.sanction_type, 'restriction', v_ts.restriction);
        if v_ts.revoked_at is null and (v_ts.end_at is null or v_ts.end_at > now()) then
          v_rev := public.admin_revoke_trade_sanction(v_ts.id, p_admin_id, v_reason, p_ip, p_user_agent);
          if coalesce((v_rev ->> 'ok')::boolean, false) then
            v_released := true;
          elsif coalesce(v_rev ->> 'error', '') = 'not_active' then
            v_not_released := 'already_lifted';
          else
            raise exception 'revoke_failed:%', coalesce(v_rev ->> 'error', 'unknown') using errcode = 'P0001';
          end if;
        else
          v_not_released := 'already_lifted';
        end if;
      end if;

    elsif v_case.reference_type = 'ACCOUNT_MODERATION' then
      select id, user_id, action, created_at
        into v_ev
        from public.user_moderation_events
       where id = v_ref;
      if not found then
        v_not_released := 'unlinked';
      elsif v_ev.user_id is distinct from v_case.requester_user_id then
        v_not_released := 'not_requester_target';
      else
        select id, status, deleted_at into v_prof
          from public.profiles
         where id = v_ev.user_id
         for update;
        v_from := lower(trim(coalesce(v_prof.status, '')));
        v_detail := jsonb_build_object('user_id', v_ev.user_id, 'event_id', v_ev.id, 'event_action', v_ev.action,
                                       'from_status', v_prof.status);
        -- only the account action the member appealed, while it is still the one in force:
        -- suspend -> suspended / ban -> blocked, no later account action, not withdrawn (restore never revives a withdrawal)
        if v_prof.id is null then
          v_not_released := 'unlinked';
        elsif coalesce(v_ev.action, '') not in ('suspend', 'ban') then
          v_not_released := 'level_not_releasable';
        elsif exists (
             select 1 from public.user_moderation_events e
              where e.user_id = v_ev.user_id
                and e.id <> v_ev.id
                and e.created_at >= v_ev.created_at
                and e.action in ('suspend', 'ban', 'restore', 'soft_delete', 'hard_delete', 'purge')) then
          v_not_released := 'superseded_by_later_action';
        elsif v_prof.deleted_at is not null then
          -- withdrawn account: the member restore never revives a withdrawal
          v_not_released := 'level_not_releasable';
        elsif v_from not in ('suspended', 'blocked') then
          -- no later action and the account is no longer suspended/blocked = already lifted
          v_not_released := 'already_lifted';
        elsif not ((v_ev.action = 'suspend' and v_from = 'suspended') or (v_ev.action = 'ban' and v_from = 'blocked')) then
          -- the account is restricted by something other than the appealed action
          v_not_released := 'superseded_by_later_action';
        else
          -- same columns as the member moderation restore (moderationActionToProfilePatch('restore'))
          update public.profiles
             set status = 'verified_user', deleted_at = null, deletion_requested_at = null
           where id = v_ev.user_id;
          insert into public.user_moderation_events (user_id, actor_id, action, from_status, to_status, reason)
          values (v_ev.user_id, p_admin_id, 'restore', v_prof.status, 'verified_user', left('[SUCCESS] ' || v_reason, 2000))
          returning id into v_log_id;
          insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
          values ('admin', p_admin_id, 'user', v_ev.user_id::text, 'moderation_restore',
                  jsonb_build_object('status', v_prof.status),
                  jsonb_build_object('status', 'verified_user', 'logId', v_log_id, 'result', 'SUCCESS',
                                     'reason', v_reason, 'via', 'support_appeal', 'support_case_id', p_case_id),
                  left(p_ip, 80), left(p_user_agent, 500));
          v_released := true;
          v_detail := v_detail || jsonb_build_object('log_id', v_log_id, 'auth_unban_required', v_from = 'blocked');
        end if;
      end if;

    else -- MOIM_SANCTION
      select id, moim_id, target_kind, target_id, level, source_report_id, ends_at, revoked_at
        into v_ms
        from public.moim_sanctions
       where id = v_ref
       for update;
      if not found then
        v_not_released := 'unlinked';
      else
        select id, host_user_id, status, name into v_moim
          from public.moims
         where id = v_ms.moim_id
         for update;
        v_detail := jsonb_build_object('moim_id', v_ms.moim_id, 'moim_sanction_id', v_ms.id,
                                       'target_kind', v_ms.target_kind, 'level', v_ms.level);
        if v_ms.target_kind = 'moim' then
          -- moim-wide sanction: the member must be this moim's host (same rule as the support reference check)
          if v_moim.id is null then
            v_not_released := 'unlinked';
          elsif v_moim.host_user_id is distinct from v_case.requester_user_id then
            v_not_released := 'not_requester_target';
          elsif v_ms.revoked_at is not null or (v_ms.ends_at is not null and v_ms.ends_at <= now()) then
            v_not_released := 'already_lifted';
          elsif coalesce(v_moim.status, '') = 'deleted' then
            -- deleted moim: the existing revoke does not run on it
            v_not_released := 'level_not_releasable';
          else
            -- existing revoke as is (moim log + audit + platform state); it raises on failure -> whole decision rolls back
            v_rev := public.moim_admin_sanction_revoke(p_admin_id, v_ms.id, v_reason);
            v_released := true;
            v_detail := v_detail || jsonb_build_object('moim_revoke', v_rev);
          end if;
        elsif v_ms.target_kind in ('member', 'host') then
          if v_ms.target_id is distinct from v_case.requester_user_id then
            v_not_released := 'not_requester_target';
          elsif v_ms.level is distinct from 'user_restrict' then
            v_not_released := 'level_not_releasable';
          elsif v_ms.revoked_at is not null then
            v_not_released := 'already_lifted';
          else
            -- new branch (no existing revoke for member/host rows). The restriction itself lives in sanctions
            -- (community restriction linked by the same report + same member, latest one) = moim_admin_sanction_rows_v link.
            select x.id, x.user_id, x.restriction, x.end_at, x.revoked_at
              into v_cs
              from public.sanctions x
             where v_ms.source_report_id is not null
               and x.source_report_kind = 'moim'
               and x.source_report_id = v_ms.source_report_id
               and x.user_id = v_ms.target_id
             order by x.created_at desc
             limit 1
             for update;
            if not found then
              v_not_released := 'unlinked';
            elsif v_cs.revoked_at is not null or (v_cs.end_at is not null and v_cs.end_at <= now()) then
              v_not_released := 'already_lifted';
            else
              v_rev := public.admin_revoke_community_sanction(v_cs.id, p_admin_id, v_reason);
              if coalesce((v_rev ->> 'ok')::boolean, false) then
                v_cs_revoked := true;
              elsif coalesce(v_rev ->> 'error', '') <> 'not_active' then
                raise exception 'revoke_failed:%', coalesce(v_rev ->> 'error', 'unknown') using errcode = 'P0001';
              end if;
              update public.moim_sanctions set revoked_at = now(), revoked_by = p_admin_id where id = v_ms.id;
              perform public.moim__admin_log(v_ms.moim_id, p_admin_id, 'admin_sanction_revoked', v_ms.id, left(v_reason, 500),
                jsonb_build_object('live_state', 'active'),
                jsonb_build_object('live_state', 'revoked', 'level', v_ms.level, 'target_kind', v_ms.target_kind,
                                   'user_id', v_ms.target_id, 'community_sanction_id', v_cs.id,
                                   'community_sanction_revoked', v_cs_revoked, 'via', 'support_appeal'));
              v_released := true;
              v_detail := v_detail || jsonb_build_object('user_id', v_ms.target_id, 'community_sanction_id', v_cs.id,
                                                         'community_sanction_revoked', v_cs_revoked,
                                                         'restriction', v_cs.restriction, 'moim_name', v_moim.name);
            end if;
          end if;
        else
          v_not_released := 'level_not_releasable';
        end if;
      end if;
    end if;

    -- accepted but not lifted: only "already lifted / already ended" is recorded as accept and closes the case.
    -- Any other reason means the restriction is still in force -> record nothing, keep the case open,
    -- and tell the admin why (reject, or handle it on the domain screen). Nothing was written above in that case.
    if not v_released then
      v_not_released := coalesce(v_not_released, 'unlinked');
      if v_not_released is distinct from 'already_lifted' then
        return jsonb_build_object('ok', false, 'error', 'not_releasable',
          'not_released_reason', v_not_released, 'detail', v_detail);
      end if;
    end if;
  end if;

  insert into public.support_appeal_decisions (case_id, reference_type, reference_id, decision, reason, decided_by)
  values (p_case_id, v_case.reference_type, v_case.reference_id, p_decision, v_reason, p_admin_id)
  returning id into v_id;

  -- close the case through the single support state table (same as admin "resolve": status, sessions,
  -- event, admin work read, requester "resolved" outbox safety net). Already closed = no change.
  v_tr := public.support_transition_case(p_case_id, 'admin_resolve', p_admin_id, null, null, null, null);
  if not coalesce((v_tr ->> 'ok')::boolean, false) then
    raise exception 'case_close_failed:%', coalesce(v_tr ->> 'error', 'unknown') using errcode = 'P0001';
  end if;

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
  values ('admin', p_admin_id, 'support_case', p_case_id::text, 'support_case.appeal_' || p_decision,
          jsonb_build_object('status', v_case.status),
          jsonb_build_object('decision', p_decision, 'decision_id', v_id, 'reference_type', v_case.reference_type,
                             'reference_id', v_case.reference_id, 'released', v_released,
                             'not_released_reason', v_not_released, 'detail', v_detail,
                             'case_closed', coalesce((v_tr ->> 'changed')::boolean, false), 'reason', v_reason),
          left(p_ip, 80), left(p_user_agent, 500));

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'decision', p_decision,
    'public_case_no', v_case.public_case_no,
    'requester_user_id', v_case.requester_user_id,
    'reference_type', v_case.reference_type,
    'reference_id', v_case.reference_id,
    'released', v_released,
    'not_released_reason', v_not_released,
    'detail', v_detail,
    'case_closed', coalesce((v_tr ->> 'changed')::boolean, false),
    'case', v_tr -> 'case'
  );
end;
$$;

revoke all on function public.admin_decide_support_appeal(uuid, text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_support_appeal(uuid, text, text, uuid, text, text) to service_role;

commit;
