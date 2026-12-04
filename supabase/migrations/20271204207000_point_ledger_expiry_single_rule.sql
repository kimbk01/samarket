-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) 결정 4 보완 — 병합 전 독립 재감사 결함 1·2
--
-- 원인(운영 12-04 pg_proc 확인):
--   1) 양수 원장을 넣는 운영 함수 10개 중 만료일을 채우는 것은 apply_community_point_reward · credit_user_points 2개뿐.
--      admin_adjust_user_points·apple_iap_admin_decide_refund(admin_credit), refund_post_ad_points·admin_feed_ad_end(ad_refund),
--      _feed_ad_release_holds·admin_reject_feed_ad_request·trade_promotion_release_hold(ad_hold_release),
--      admin_promotion_end·admin_trade_promotion_end(refund) 는 직접 INSERT 하며 만료일을 비운다.
--      정책 제외 유형은 ["charge","admin_adjust"] 인데 실제 관리자 지급 유형 이름은 admin_credit →
--      관리자 지급·광고 환급이 1건만 생겨도 예약 작업 「만료일 없는 적립」 검사가 매일 500, 그 포인트는 영원히 안 만료.
--   2) credit_user_points 로 들어오는 보류 해제·환불(ad_hold_release·ad_refund)은 원래 포인트가 충전분(만료 제외)이어도
--      새 365일 만료가 붙어 회원이 산 포인트가 1년 뒤 사라진다.
--
-- 수정(단일 정의 — 원장 INSERT 한 곳):
--   a) point_ledger_policy_expires_at 이 만료 규칙의 유일한 정의:
--      - 돌려받는 포인트(ad_refund·ad_hold_release·refund)는 만료일 없음 — 원래 포인트의 출처(충전·적립)를 원장이 알 수 없어
--        회원 손실이 없는 쪽으로 정함(결정: 작업자 권장안, 보고에 기재).
--      - admin_credit 은 정책의 admin_adjust 와 같은 유형으로 본다(관리자 지급 = 정책의 「관리자 조정」 제외).
--   b) BEFORE INSERT 트리거 point_ledger_fill_expiry — 양수·만료일 빈 행은 어느 함수가 넣든 적립 시각 + 위 규칙으로 채운다.
--      (지금·앞으로 생길 모든 적립 경로가 같은 규칙. 함수마다 고치는 방식은 이번처럼 빠뜨림이 생긴다.)
--   c) 예약 작업 검사 point_ledger_missing_expiry_count() — 「규칙상 만료일이 있어야 하는데 비어 있는 행」만 센다.
--      TS 가 정책 제외 목록을 따로 해석하지 않는다(lib/points/point-expire-db.ts countPointLedgerMissingExpiry → 이 함수).
--
-- 운영 영향: 지금 양수 원장은 reward 30행(만료일 채우기는 20271204200000 이 처리). 트리거는 INSERT 때만 동작, 기존 행 변경 없음.
--            기존 트리거 trg_point_ledger_apple_fund_guard 와 독립(이름 순서상 guard 가 먼저, guard 는 만료일 칸을 보지 않음).
--   d) admin_run_point_expire 후보 = 적립 때 정한 만료일(expires_at)만 본다. 정책 제외 목록을 다시 거르지 않는다
--      (예전: 후보에서 정책 제외 유형을 또 걸러 규칙이 두 곳 — admin_credit·환급 대응이 없어 서로 어긋남. 병합 전 재감사 결함 3).
--      운영 12-04 pg_get_functiondef 정의에서 그 한 줄만 뺐다.
-- 재발 방지: vitest lib/points/__tests__/point-expire-at-accrual-migration.test.ts (트리거·규칙·검사 함수 마지막 정의).

-- a) 만료 규칙 단일 정의 -------------------------------------------------------------
create or replace function public.point_ledger_policy_expires_at(p_entry_type text, p_earned_at timestamptz)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select case
           when pol.id is null or p_earned_at is null then null
           -- 돌려받는 포인트: 원래 포인트의 만료 여부를 알 수 없으므로 만료하지 않는다(회원 손실 방지)
           when coalesce(p_entry_type, '') in ('ad_refund', 'ad_hold_release', 'refund') then null
           -- 관리자 지급(admin_credit) = 정책의 관리자 조정(admin_adjust)
           when (case when p_entry_type = 'admin_credit' then 'admin_adjust' else coalesce(p_entry_type, '') end)
                = any (coalesce(pol.exclude_entry_types, '{}'::text[])) then null
           else p_earned_at + make_interval(days => pol.expire_after_days)
         end
    from (select 1) one
    left join lateral (
      select p.id, p.exclude_entry_types, p.expire_after_days
        from public.point_expire_policies p
       where p.is_active
       order by p.updated_at desc
       limit 1
    ) pol on true;
$$;

revoke all on function public.point_ledger_policy_expires_at(text, timestamptz) from public;
revoke all on function public.point_ledger_policy_expires_at(text, timestamptz) from anon, authenticated;
grant execute on function public.point_ledger_policy_expires_at(text, timestamptz) to service_role;

-- b) 모든 적립 경로에 같은 규칙 — BEFORE INSERT 트리거 ------------------------------------
create or replace function public.point_ledger_fill_expiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.amount > 0 and new.expires_at is null and new.expired_amount is null then
    new.earned_at := coalesce(new.earned_at, now());
    new.expires_at := public.point_ledger_policy_expires_at(new.entry_type, new.earned_at);
  end if;
  return new;
end;
$$;

revoke all on function public.point_ledger_fill_expiry() from public;
revoke all on function public.point_ledger_fill_expiry() from anon, authenticated;

drop trigger if exists trg_point_ledger_fill_expiry on public.point_ledger;
create trigger trg_point_ledger_fill_expiry
  before insert on public.point_ledger
  for each row execute function public.point_ledger_fill_expiry();

-- c) 예약 작업 검사 — 규칙상 만료일이 있어야 하는데 빈 행 수 ----------------------------------
--    지금 활성 정책이 적용된 뒤(정책 updated_at 이후) 적립된 행만 판정한다. 그 전 행은 적립 당시 정책으로 이미 정해졌고,
--    운영자가 정책 제외 유형을 바꿨다고 과거 행을 「빠진 행」으로 다시 판정하면 예약 작업이 매일 실패한다(병합 전 재감사 결함 3).
create or replace function public.point_ledger_missing_expiry_count()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*)
    from public.point_ledger l
    join lateral (
      select p.updated_at
        from public.point_expire_policies p
       where p.is_active
       order by p.updated_at desc
       limit 1
    ) pol on true
   where l.amount > 0
     and l.expires_at is null
     and l.expired_amount is null
     and coalesce(l.earned_at, l.created_at) >= pol.updated_at
     and public.point_ledger_policy_expires_at(l.entry_type, coalesce(l.earned_at, l.created_at)) is not null;
$$;

revoke all on function public.point_ledger_missing_expiry_count() from public;
revoke all on function public.point_ledger_missing_expiry_count() from anon, authenticated;
grant execute on function public.point_ledger_missing_expiry_count() to service_role;

-- d) 만료 실행 후보 = 적립 때 정한 만료일만 (운영 현재 정의 기준, 제외 유형 재필터 한 줄 제거) -----------------
CREATE OR REPLACE FUNCTION public.admin_run_point_expire(p_as_of_date date, p_actor_id uuid, p_actor_nickname text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_policy public.point_expire_policies%ROWTYPE;
  v_run_time timestamptz;
  v_actor_type text;
  v_actor_nick text;
  v_user record;
  v_balance integer;
  v_deduct integer;
  v_exec_id uuid;
  v_ledger_id uuid;
  v_exec_ids uuid[] := ARRAY[]::uuid[];
  v_total integer := 0;
  v_skipped integer := 0;
  v_ids uuid[];
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_as_of_date IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_as_of_date');
  END IF;
  -- 미래 기준일 소멸 금지 (Asia/Manila 오늘까지만 — 라우트 검사와 동일)
  IF p_as_of_date > (now() AT TIME ZONE 'Asia/Manila')::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'as_of_date_in_future');
  END IF;

  v_actor_type := CASE WHEN p_actor_id IS NULL THEN 'system' ELSE 'admin' END;
  v_actor_nick := coalesce(nullif(btrim(p_actor_nickname), ''), '관리자');

  -- 소멸 실행은 한 번에 하나만 (두 실행이 같은 후보를 동시에 읽어 이중 차감하는 것 방지)
  PERFORM pg_advisory_xact_lock(hashtext('public.admin_run_point_expire'));

  SELECT * INTO v_policy
    FROM public.point_expire_policies
   WHERE is_active
   ORDER BY updated_at DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'executionIds', '[]'::jsonb, 'totalExpired', 0,
      'policyId', NULL, 'asOfDate', p_as_of_date, 'skippedUsers', 0);
  END IF;

  -- 기존 TS: new Date("YYYY-MM-DD") = 해당 날짜 00:00 UTC
  v_run_time := (p_as_of_date::timestamp AT TIME ZONE 'UTC');

  -- 후보 = 적립 때 정한 만료일(point_ledger_policy_expires_at · 원장 INSERT 트리거)이 기준 시각까지 된 적립분, created_at 오름차순 최대 5000건.
  -- 정책 제외 유형은 적립 때 만료일을 비워 두는 것으로 이미 반영된다 — 여기서 다시 거르지 않는다(규칙 한 곳 · 병합 전 재감사 결함 3).
  -- 재감사 v2 §2-3: 조건을 LIMIT 안쪽에서 건다. 실행 도중 expired_amount 표시로 창이 바뀌지 않도록 시작 시점에 id 를 고정한다.
  v_ids := ARRAY(
    SELECT l.id
      FROM public.point_ledger l
     WHERE l.amount > 0
       AND l.expires_at IS NOT NULL
       AND l.expired_amount IS NULL
       AND l.expires_at <= v_run_time
     ORDER BY l.created_at ASC
     LIMIT 5000
  );

  -- 회원 순서 = 첫 후보 적립분의 created_at 순 (기존 Map 삽입 순서와 동일)
  FOR v_user IN
    SELECT c.user_id,
           sum(c.amount)::integer AS user_total,
           coalesce((SELECT p.nickname FROM public.profiles p WHERE p.id = c.user_id), '') AS nickname
      FROM public.point_ledger c
     WHERE c.id = ANY (v_ids)
     GROUP BY c.user_id
     ORDER BY min(c.created_at), c.user_id
  LOOP
    PERFORM 1 FROM public.profiles WHERE id = v_user.user_id FOR UPDATE;

    v_balance := greatest(0, public.sum_user_point_ledger(v_user.user_id));
    v_deduct := least(v_user.user_total, v_balance);
    IF v_deduct < 1 THEN
      -- P1 (Owner 2026-11-03 「DB 2건 승인」): 잔액 0 이하라 소멸할 포인트가 없으면 후보 적립분을 「소멸 0」으로 표시한다.
      -- 이전에는 표시 없이 건너뛰어, 다음 실행에서 같은 적립분이 다시 후보가 되어 그 사이 충전한 포인트에서 빠질 수 있었다.
      UPDATE public.point_ledger l
         SET expired_amount = 0
       WHERE l.id = ANY (v_ids)
         AND l.user_id = v_user.user_id
         AND l.expired_amount IS NULL;
      INSERT INTO public.point_action_logs (
        action_type, actor_type, actor_id, actor_nickname,
        target_user_id, target_user_nickname, related_id, note
      ) VALUES (
        'expire_points_skipped', v_actor_type, coalesce(p_actor_id::text, ''), v_actor_nick,
        v_user.user_id, v_user.nickname, p_as_of_date::text,
        '포인트 만료 대상 ' || v_user.user_total || 'P — 잔액 0 이하라 소멸 0P (적립분 소멸 처리 표시)'
      );
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.point_expire_executions (
      execution_date, policy_id, target_user_id, target_user_nickname,
      total_candidate_point, expired_point, remaining_point, execution_status
    ) VALUES (
      p_as_of_date, v_policy.id, v_user.user_id, v_user.nickname,
      v_user.user_total, v_deduct, greatest(0, v_balance - v_deduct), 'success'
    )
    RETURNING id INTO v_exec_id;

    INSERT INTO public.point_ledger (
      user_id, entry_type, amount, balance_after, related_type, related_id,
      description, actor_type, actor_id
    ) VALUES (
      v_user.user_id, 'expire', -v_deduct, v_balance - v_deduct, 'admin_manual', v_exec_id::text,
      left('포인트 만료 (' || v_policy.policy_name || ')', 500), v_actor_type, p_actor_id
    )
    RETURNING id INTO v_ledger_id;

    UPDATE public.point_ledger l
       SET expired_amount = l.amount
     WHERE l.id = ANY (v_ids)
       AND l.user_id = v_user.user_id
       AND l.expired_amount IS NULL;

    PERFORM public.project_user_point_balance_from_ledger(v_user.user_id);

    INSERT INTO public.point_expire_logs (
      execution_id, ledger_entry_id, user_id, user_nickname, expired_point,
      expires_at, action_type, actor_type, note
    )
    SELECT v_exec_id, c.id, c.user_id, v_user.nickname, c.amount,
           c.expires_at, 'expire', v_actor_type, c.description
      FROM public.point_ledger c
     WHERE c.id = ANY (v_ids)
       AND c.user_id = v_user.user_id
     ORDER BY c.created_at, c.id;

    INSERT INTO public.point_action_logs (
      action_type, actor_type, actor_id, actor_nickname,
      target_user_id, target_user_nickname, related_id, note
    ) VALUES (
      'expire_points', v_actor_type, coalesce(p_actor_id::text, ''), v_actor_nick,
      v_user.user_id, v_user.nickname, v_ledger_id::text, '포인트 만료 -' || v_deduct || 'P'
    );

    v_exec_ids := v_exec_ids || v_exec_id;
    v_total := v_total + v_deduct;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'executionIds', to_jsonb(v_exec_ids),
    'totalExpired', v_total,
    'policyId', v_policy.id,
    'asOfDate', p_as_of_date,
    'skippedUsers', v_skipped
  );
END;
$function$;
