-- 금액 정수 PHP(센타보 없음) 3단계 — 입구 막기 (Owner 2026-12-02 「설계대로 구현」 · docs/audit/cash-whole-php-design-2026-12-02.md §2 3단계)
-- 저장 칸은 센타보(minor) 그대로. 들어오는 금액이 100 의 배수(정수 PHP)가 아니면 거절한다.
--
-- 1) 금액을 직접 받는 DB 함수 — 운영 현재 정의(pg_get_functiondef)를 그대로 쓰고, 기존 금액 검사 바로 앞에 검사 한 줄만 넣는다.
--    기준 문장이 정확히 1번 나오지 않으면 적용을 멈춘다(운영 정의가 설계 때와 다르면 덮어쓰지 않음).
--    · owner_create_business_cash_charge_request  사장님 Cash 충전 신청
--    · admin_adjust_business_cash                  관리자 Cash 잔액 조정
--    · admin_delivery_ad_business_cash_credit      관리자 광고 Cash 지급
--    · admin_delivery_ad_extend                    광고 연장 (결제액·하루 단가)
--    · admin_update_platform_popup_ad_package      팝업 광고 상품 가격
--    · admin_decide_store_commission_adjustment    수수료 환급 결정 (승인액)
-- 2) 가격 설정 표 — CHECK (값 % 100 = 0). 12-02 운영 조회: 광고 상품 12 · 연장 정책 1 · 파트너 1 · 팝업 1 · 단가 0 모두 정수 PHP.
--    파트너 월 요금은 표 CHECK 로 막히므로 owner_apply_partner_membership(설정값을 그대로 차감)은 바꾸지 않는다.
-- 3) Cash 충전 신청 표 — CHECK (amount_minor % 100 = 0). 운영 0건.
-- 4) Cash 를 만드는 계산(광고 환불 2곳·Coin 전환)도 정수 PHP 로 내림. 5) Apple Cash 상품 CHECK.
-- 오류 코드: amount_not_whole_php (화면 문구 「금액은 1페소 단위로 입력해 주세요」).
-- 되돌리기: 이 파일 적용 전 각 함수 정의는 같은 문장에서 넣은 IF 한 블록을 빼면 같다(데이터 변경 없음) · CHECK 는 DROP CONSTRAINT.

do $mig$
declare
  r record;
  v_def text;
  v_new text;
  v_cnt int;
begin
  for r in
    select * from (values
      ('public.owner_create_business_cash_charge_request(uuid, uuid, bigint, text, text, text, text)'::regprocedure,
       'IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN',
       E'IF p_amount_minor IS NOT NULL AND p_amount_minor % 100 <> 0 THEN\n    RETURN jsonb_build_object(''ok'', false, ''error'', ''amount_not_whole_php'');\n  END IF;\n  '),
      ('public.admin_adjust_business_cash(uuid, uuid, text, bigint, text, text, text, boolean)'::regprocedure,
       'IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN',
       E'IF p_amount_minor IS NOT NULL AND p_amount_minor % 100 <> 0 THEN\n    RETURN jsonb_build_object(''ok'', false, ''error'', ''amount_not_whole_php'');\n  END IF;\n  '),
      ('public.admin_delivery_ad_business_cash_credit(uuid, uuid, bigint, text, text, text)'::regprocedure,
       'IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN',
       E'IF p_amount_minor IS NOT NULL AND p_amount_minor % 100 <> 0 THEN\n    RETURN jsonb_build_object(''ok'', false, ''error'', ''amount_not_whole_php'');\n  END IF;\n  '),
      ('public.admin_delivery_ad_extend(uuid, text, uuid, timestamptz, text, integer, timestamptz, timestamptz, bigint, bigint, integer, text, text, text)'::regprocedure,
       'IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN',
       E'IF (p_amount_minor IS NOT NULL AND p_amount_minor % 100 <> 0)\n     OR (p_unit_price_minor IS NOT NULL AND p_unit_price_minor % 100 <> 0) THEN\n    RETURN jsonb_build_object(''ok'', false, ''error'', ''amount_not_whole_php'');\n  END IF;\n  '),
      ('public.admin_update_platform_popup_ad_package(uuid, uuid, bigint, integer, boolean, timestamptz)'::regprocedure,
       'if p_price_minor is not null and (p_price_minor < 1 or p_price_minor > 100000000) then',
       E'if p_price_minor is not null and p_price_minor % 100 <> 0 then\n    return jsonb_build_object(''ok'', false, ''error'', ''amount_not_whole_php'');\n  end if;\n  ')
    ) as t(fn, anchor, guard)
  loop
    v_def := pg_get_functiondef(r.fn);
    v_cnt := (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor);
    if v_cnt <> 1 then
      raise exception 'cash_whole_php: % anchor count % (expected 1) — 운영 정의가 설계와 다름', r.fn, v_cnt;
    end if;
    if position('amount_not_whole_php' in v_def) > 0 then
      continue; -- 이미 적용됨
    end if;
    v_new := replace(v_def, r.anchor, r.guard || r.anchor);
    execute v_new;
  end loop;

  -- 수수료 환급 결정: 승인액(없으면 부과 총액)이 정해진 바로 뒤
  v_def := pg_get_functiondef('public.admin_decide_store_commission_adjustment(uuid, uuid, text, bigint, text, text)'::regprocedure);
  if position('amount_not_whole_php' in v_def) = 0 then
    v_cnt := (length(v_def) - length(replace(v_def, 'v_approved := coalesce(p_approved_minor, v_total);', '')))
             / length('v_approved := coalesce(p_approved_minor, v_total);');
    if v_cnt <> 1 then
      raise exception 'cash_whole_php: admin_decide_store_commission_adjustment anchor count % (expected 1)', v_cnt;
    end if;
    v_new := replace(v_def, 'v_approved := coalesce(p_approved_minor, v_total);',
      E'v_approved := coalesce(p_approved_minor, v_total);\n  IF v_approved % 100 <> 0 THEN\n    RETURN jsonb_build_object(''ok'', false, ''error'', ''amount_not_whole_php'');\n  END IF;');
    execute v_new;
  end if;
end;
$mig$;

-- 가격 설정·충전 신청 표 — 정수 PHP 만 (기존 값 모두 정수 · 12-02 운영 조회)
alter table public.delivery_ad_packages
  drop constraint if exists delivery_ad_packages_price_whole_php,
  add constraint delivery_ad_packages_price_whole_php check (price_amount_minor is null or price_amount_minor % 100 = 0);
alter table public.delivery_ad_extension_policy
  drop constraint if exists delivery_ad_extension_policy_price_whole_php,
  add constraint delivery_ad_extension_policy_price_whole_php check (additional_day_price_minor is null or additional_day_price_minor % 100 = 0);
alter table public.delivery_ad_partner_config
  drop constraint if exists delivery_ad_partner_config_fee_whole_php,
  add constraint delivery_ad_partner_config_fee_whole_php check (monthly_fee_minor is null or monthly_fee_minor % 100 = 0);
alter table public.delivery_ad_pricing_policies
  drop constraint if exists delivery_ad_pricing_policies_unit_whole_php,
  add constraint delivery_ad_pricing_policies_unit_whole_php check (unit_amount_minor is null or unit_amount_minor % 100 = 0);
alter table public.platform_popup_ad_packages
  drop constraint if exists platform_popup_ad_packages_price_whole_php,
  add constraint platform_popup_ad_packages_price_whole_php check (price_minor is null or price_minor % 100 = 0);
alter table public.business_cash_charge_requests
  drop constraint if exists business_cash_charge_requests_amount_whole_php,
  add constraint business_cash_charge_requests_amount_whole_php check (amount_minor % 100 = 0);

-- 4) Cash 를 만들어 내는 계산 3곳 — 정수 PHP 로 내림 (재감사 12-02: 센타보 환불·전환이 잔액에 남음)
--    · 광고 중간 종료 환불(남은 기간 비율) · 팝업 광고 중간 종료 환불 · Coin → Cash 전환
--    floor(x)::bigint → (floor(x / 100)::bigint * 100) / trunc(p * rate * 100) → trunc(p * rate) * 100
do $mig2$
declare
  r record;
  v_def text;
  v_cnt int;
begin
  for r in
    select * from (values
      ('public.admin_delivery_ad_end_with_refund(uuid, uuid, text, text, boolean)'::regprocedure,
       'v_refund := floor((v_paid + v_ext_paid) * v_remaining / v_total)::bigint;',
       'v_refund := (floor((v_paid + v_ext_paid) * v_remaining / v_total / 100)::bigint * 100);'),
      ('public.admin_delivery_ad_end_with_refund(uuid, uuid, text, text, boolean)'::regprocedure,
       'v_refund := floor(v_paid * v_seg_left / v_seg_len)::bigint;',
       'v_refund := (floor(v_paid * v_seg_left / v_seg_len / 100)::bigint * 100);'),
      ('public.admin_delivery_ad_end_with_refund(uuid, uuid, text, text, boolean)'::regprocedure,
       'v_refund := v_refund + floor(v_seg.final_extension_amount_minor * v_seg_left / v_seg_len)::bigint;',
       'v_refund := v_refund + (floor(v_seg.final_extension_amount_minor * v_seg_left / v_seg_len / 100)::bigint * 100);'),
      ('public.admin_platform_popup_owner_end_with_refund(uuid, uuid, text, text, boolean)'::regprocedure,
       'v_refund := floor(v_paid * v_remaining / v_total)::bigint;',
       'v_refund := (floor(v_paid * v_remaining / v_total / 100)::bigint * 100);'),
      ('public.convert_store_economic_points_to_business_cash(uuid, uuid, integer, integer, text)'::regprocedure,
       'v_credit_minor := trunc(p_points * v_policy.rate_pesos_per_point * 100);',
       'v_credit_minor := trunc(p_points * v_policy.rate_pesos_per_point) * 100;')
    ) as t(fn, anchor, repl)
  loop
    v_def := pg_get_functiondef(r.fn);
    if position(r.repl in v_def) > 0 then
      continue; -- 이미 적용됨
    end if;
    v_cnt := (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor);
    if v_cnt <> 1 then
      raise exception 'cash_whole_php: % anchor count % (expected 1)', r.fn, v_cnt;
    end if;
    execute replace(v_def, r.anchor, r.repl);
  end loop;
end;
$mig2$;

-- 5) Apple 인앱 Cash 상품 — 결제는 Apple 에서 먼저 끝나므로 상품 금액부터 정수 PHP (운영 Cash 상품 0개 · 12-02)
alter table public.apple_iap_products
  drop constraint if exists apple_iap_products_cash_whole_php,
  add constraint apple_iap_products_cash_whole_php check (cash_amount_minor is null or cash_amount_minor % 100 = 0);
