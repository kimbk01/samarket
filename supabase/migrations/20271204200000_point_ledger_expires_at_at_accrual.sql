-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-2·§2-3 · 결정 4 「포인트 만료일 = 적립 시점에 정책 일수로 고정」
--
-- 원인(운영 12-04 확인): 적립 함수 apply_community_point_reward · credit_user_points 가 point_ledger.expires_at 을 비워 두었고,
-- 정책의 만료 일수(expire_after_days)를 읽는 운영 함수가 0개였다. 정책은 「365일 뒤 자동 만료 · 자동 만료 켜짐」인데
-- 양수 적립 29행(145P, 12-04 17시 PHT 기준) 모두 expires_at null → 자동 만료·어드민 만료 실행·회원 「곧 만료」가 영원히 0.
-- 또 admin_run_point_expire 가 후보를 created_at 순 LIMIT 5000 으로 먼저 자른 뒤 제외 유형·기한으로 걸러,
-- 제외 유형·기한 안 된 행이 5,000을 채우면 기한 지난 적립이 영원히 창 밖에 남는 구조였다.
--
-- 수정(운영 현재 정의 pg_get_functiondef 기준):
--   1) 공통 함수 point_ledger_policy_expires_at(entry_type, earned_at) — 활성 정책(최근 수정 1개, admin_run_point_expire 와 같은 선택)
--      의 제외 유형이면 null, 아니면 적립 시각 + expire_after_days. 활성 정책이 없으면 null.
--   2) apply_community_point_reward — 적립 행에 earned_at = now(), expires_at = 공통 함수('reward', now()).
--   3) credit_user_points — 호출자가 비우면 earned_at = now(), expires_at = 공통 함수(p_entry_type, earned_at).
--      (호출 6곳 lib/ads·lib/promotion·lib/trade-ads·lib/points 는 모두 비워 둔다 → TS 변경 없이 이 함수에서 채움)
--   4) admin_run_point_expire — 제외 유형·기한 조건을 LIMIT 안쪽으로 (TS 모의 lib/points/point-expire-db.ts 도 같이).
--   5) 기존 적립분 채우기 — 만료일 없는 양수·미만료·제외 유형 아닌 행 = created_at + 활성 정책 일수 (earned_at 도 created_at).
--   6) 후보·「만료일 없는 적립」 조회 색인(양수·미만료 행만, 작은 부분 색인).
--
-- 재발 방지: 예약 작업 /api/cron/point-expire 가 매일 「만료일 없는 적립 수」를 감사 기록에 남기고 0 이 아니면 실패(500).
--            vitest lib/points/__tests__/point-expire-at-accrual-migration.test.ts 가 세 함수의 마지막 정의를 검사.
-- 운영 영향: 첫 만료는 가장 이른 적립(2026-12-02) + 365일 = 2027-12-02 → 지금 차감 0. 회원 「곧 만료」 표시가 채워진다.

-- 1) 공통 함수 ------------------------------------------------------------------
create or replace function public.point_ledger_policy_expires_at(p_entry_type text, p_earned_at timestamptz)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select case
           when pol.id is null or p_earned_at is null then null
           when coalesce(p_entry_type, '') = any (coalesce(pol.exclude_entry_types, '{}'::text[])) then null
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

-- 2) apply_community_point_reward (운영 정의 + earned_at·expires_at) -------------------
CREATE OR REPLACE FUNCTION public.apply_community_point_reward(p_user_id uuid, p_execution_key text, p_board_key text, p_action_type text, p_target_id text, p_target_type text, p_user_nickname text, p_user_type text, p_reward_type text, p_base_point integer, p_multiplier numeric, p_final_point integer, p_status text, p_reason text, p_policy_snapshot jsonb, p_description text, p_capped boolean DEFAULT false, p_cooldown_blocked boolean DEFAULT false, p_duplicate_blocked boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_key text;
  v_existing record;
  v_exec_id uuid;
  v_ledger_id uuid;
  v_sum integer;
  v_balance integer;
  v_status text;
  v_final integer;
  v_now timestamptz := now();
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_key := trim(coalesce(p_execution_key, ''));
  IF p_user_id IS NULL OR v_key = '' OR coalesce(trim(p_target_id), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'user_not_found');
  END IF;

  SELECT * INTO v_existing
    FROM public.point_reward_executions
   WHERE execution_key = v_key
   FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'execution_id', v_existing.id,
      'ledger_id', v_existing.related_ledger_id,
      'status', v_existing.status,
      'final_point', v_existing.final_point,
      'base_point', v_existing.base_point,
      'applied_multiplier', v_existing.applied_multiplier,
      'balance_after', public.sum_user_point_ledger(p_user_id)
    );
  END IF;

  v_status := CASE
    WHEN lower(coalesce(p_status, '')) = 'success' AND coalesce(p_final_point, 0) > 0 THEN 'success'
    ELSE 'blocked'
  END;
  v_final := CASE WHEN v_status = 'success' THEN p_final_point ELSE 0 END;

  INSERT INTO public.point_reward_executions (
    execution_key, board_key, action_type, target_id, target_type,
    user_id, user_nickname, user_type, reward_type,
    base_point, applied_multiplier, final_point,
    capped, cooldown_blocked, duplicate_blocked,
    status, reason, policy_snapshot
  ) VALUES (
    v_key,
    coalesce(nullif(trim(p_board_key), ''), 'general'),
    coalesce(nullif(trim(p_action_type), ''), 'write'),
    trim(p_target_id),
    coalesce(nullif(trim(p_target_type), ''), 'post'),
    p_user_id,
    coalesce(p_user_nickname, ''),
    coalesce(nullif(trim(p_user_type), ''), 'free'),
    coalesce(nullif(trim(p_reward_type), ''), 'fixed'),
    coalesce(p_base_point, 0),
    coalesce(p_multiplier, 1),
    v_final,
    coalesce(p_capped, false),
    coalesce(p_cooldown_blocked, false),
    coalesce(p_duplicate_blocked, false),
    v_status,
    nullif(trim(coalesce(p_reason, '')), ''),
    coalesce(p_policy_snapshot, '{}'::jsonb)
  )
  RETURNING id INTO v_exec_id;

  IF v_status = 'success' THEN
    v_sum := public.sum_user_point_ledger(p_user_id);
    v_balance := v_sum + v_final;
    -- 재감사 v2 §2-2: 만료일을 적립 시점에 활성 정책 일수로 고정 (결정 4)
    INSERT INTO public.point_ledger (
      user_id, entry_type, amount, balance_after,
      related_type, related_id, description, actor_type,
      earned_at, expires_at
    ) VALUES (
      p_user_id,
      'reward',
      v_final,
      v_balance,
      'community_reward',
      trim(p_target_id),
      left(coalesce(p_description, '커뮤니티 보상'), 500),
      'system',
      v_now,
      public.point_ledger_policy_expires_at('reward', v_now)
    )
    RETURNING id INTO v_ledger_id;

    UPDATE public.point_reward_executions
       SET related_ledger_id = v_ledger_id
     WHERE id = v_exec_id;

    INSERT INTO public.point_reward_logs (
      execution_id, related_ledger_id, action_type, board_key,
      target_id, target_type, user_id, point_amount, balance_after, note
    ) VALUES (
      v_exec_id, v_ledger_id, 'reward',
      coalesce(nullif(trim(p_board_key), ''), 'general'),
      trim(p_target_id),
      coalesce(nullif(trim(p_target_type), ''), 'post'),
      p_user_id, v_final, v_balance,
      left(coalesce(p_description, '커뮤니티 보상'), 200)
    );

    PERFORM public.project_user_point_balance_from_ledger(p_user_id);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'execution_id', v_exec_id,
    'ledger_id', v_ledger_id,
    'status', v_status,
    'final_point', v_final,
    'base_point', coalesce(p_base_point, 0),
    'applied_multiplier', coalesce(p_multiplier, 1),
    'balance_after', public.sum_user_point_ledger(p_user_id)
  );
EXCEPTION
  WHEN unique_violation THEN
    SELECT * INTO v_existing
      FROM public.point_reward_executions
     WHERE execution_key = v_key;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'execution_id', v_existing.id,
        'ledger_id', v_existing.related_ledger_id,
        'status', v_existing.status,
        'final_point', v_existing.final_point,
        'base_point', v_existing.base_point,
        'applied_multiplier', v_existing.applied_multiplier,
        'balance_after', public.sum_user_point_ledger(p_user_id)
      );
    END IF;
    RAISE;
END;
$function$;

-- 3) credit_user_points (운영 정의 + 비운 만료일 채움) ----------------------------------
CREATE OR REPLACE FUNCTION public.credit_user_points(p_user_id uuid, p_amount integer, p_entry_type text, p_related_type text, p_related_id text, p_description text, p_actor_type text, p_earned_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_related_id text := btrim(coalesce(p_related_id, ''));
  v_related_type text := btrim(coalesce(p_related_type, ''));
  v_existing uuid;
  v_sum integer;
  v_id uuid;
  v_earned_at timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_user_id IS NULL OR p_amount IS NULL OR p_amount < 1
     OR v_related_id = '' OR v_related_type = ''
     OR coalesce(btrim(p_actor_type), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
  END IF;
  IF p_entry_type IS NULL OR p_entry_type NOT IN ('ad_hold_release', 'ad_refund') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_entry_type');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'user_not_found');
  END IF;

  SELECT id INTO v_existing
    FROM public.point_ledger
   WHERE user_id = p_user_id AND entry_type = p_entry_type
     AND related_type = v_related_type AND related_id = v_related_id
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'ledger_id', v_existing,
      'balance_after', public.project_user_point_balance_from_ledger(p_user_id));
  END IF;

  v_sum := public.sum_user_point_ledger(p_user_id);
  -- 재감사 v2 §2-2: 호출자가 만료일을 비우면 적립 시점에 활성 정책 일수로 고정 (결정 4 · 제외 유형이면 null)
  v_earned_at := coalesce(p_earned_at, now());

  BEGIN
    INSERT INTO public.point_ledger
      (user_id, entry_type, amount, balance_after, related_type, related_id, description, actor_type,
       earned_at, expires_at)
    VALUES
      (p_user_id, p_entry_type, p_amount, v_sum + p_amount, v_related_type, v_related_id,
       left(coalesce(p_description, ''), 500), p_actor_type,
       v_earned_at,
       coalesce(p_expires_at, public.point_ledger_policy_expires_at(p_entry_type, v_earned_at)))
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true,
      'balance_after', public.project_user_point_balance_from_ledger(p_user_id));
  END;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'ledger_id', v_id,
    'balance_before', v_sum,
    'balance_after', public.project_user_point_balance_from_ledger(p_user_id));
END;
$function$;

-- 4) admin_run_point_expire (운영 정의 + 거름 조건을 LIMIT 안쪽으로) -----------------------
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

  -- 후보 = 정책 제외 유형이 아니고 기준 시각까지 기한이 된 적립분 중 created_at 오름차순 최대 5000건.
  -- 재감사 v2 §2-3: 거름 조건을 LIMIT 안쪽에서 건다(예전엔 5000건을 먼저 자른 뒤 걸러 기한 지난 적립이 창 밖에 남을 수 있었음).
  -- 실행 도중 expired_amount 표시로 창이 바뀌지 않도록 시작 시점에 id 를 고정한다.
  v_ids := ARRAY(
    SELECT l.id
      FROM public.point_ledger l
     WHERE l.amount > 0
       AND l.expires_at IS NOT NULL
       AND l.expired_amount IS NULL
       AND NOT (l.entry_type = ANY (coalesce(v_policy.exclude_entry_types, '{}'::text[])))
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

-- 5) 기존 적립분 만료일 채우기 (적립 시각 created_at + 활성 정책 일수 · 제외 유형 제외) ------------
update public.point_ledger l
   set earned_at = coalesce(l.earned_at, l.created_at),
       expires_at = l.created_at + make_interval(days => pol.expire_after_days)
  from (
    select p.expire_after_days, p.exclude_entry_types
      from public.point_expire_policies p
     where p.is_active
     order by p.updated_at desc
     limit 1
  ) pol
 where l.amount > 0
   and l.expires_at is null
   and l.expired_amount is null
   and not (l.entry_type = any (coalesce(pol.exclude_entry_types, '{}'::text[])));

-- 6) 후보 창·「만료일 없는 적립」 조회 색인 (양수·미만료 행만) ---------------------------------
create index if not exists point_ledger_expire_open_credit_idx
  on public.point_ledger (created_at)
  where amount > 0 and expired_amount is null;
