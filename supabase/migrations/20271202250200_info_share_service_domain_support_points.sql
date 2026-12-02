-- 정보 공유 어드민 5단계 B — 문의·충전·원장 도메인 칸 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-4 D4·D6 · §6 5행)
--
-- 원인:
--   D4 문의(support_cases)에 서비스 구분 칸이 없어 참조 종류로 추정 → 정보 공유 문의 화면에 전 회원 충전 문의(POINT_CHARGE_REQUEST 전부)와
--      참조 없는 신고(REPORT, 거래 신고 포함)가 섞였다.
--   D6 포인트 충전 신청(point_charge_requests)·원장 관리자 지급(point_ledger admin_manual)에 서비스 구분 칸이 없어
--      정보 공유 것만 가려낼 수 없었다.
--
-- 변경:
--   1. point_charge_requests.service_domain text NULL CHECK ('community','trade')
--      — 회원이 정보 공유 상위노출 시트에서 충전으로 넘어온 신청만 'community'(거래 시트 = 'trade'), 그 외·기존 행 = NULL(모름, 채우지 않음).
--   2. point_ledger.service_domain text NULL CHECK ('community','trade')
--      — 정보 공유 화면에서 한 관리자 지급·회수(admin_manual)만 'community'. 기존 행 = NULL(채우지 않음).
--   3. admin_adjust_user_points 에 선택 인자 p_service_domain text DEFAULT NULL 추가 (원장 행에 같이 기록).
--      원장은 같은 트랜잭션 안에서 RPC 가 넣으므로 서버가 나중에 따로 UPDATE 하지 않는다(부분 실패·경합 없음).
--      옛 5인자 서명은 지우고 6인자로 다시 만든다 — 5개 이름 인자로 부르는 기존 호출(관리자 회원 포인트 화면·원장 허브)은 기본값으로 그대로 맞는다.
--   4. admin_point_charge_requests_search_page 에 선택 인자 p_service_domain text DEFAULT NULL 추가 (정보 공유 범위 텍스트 검색).
--      옛 4인자 서명은 지우고 5인자로 다시 만든다 — 기존 4개 이름 인자 호출은 기본값으로 그대로 맞는다.
--   5. support_cases.service_domain text NULL CHECK ('community','trade')
--      + 판정 함수 support_case_service_domain_of(reference_type, reference_id, category)
--      + BEFORE INSERT OR UPDATE OF reference_type, reference_id, category 트리거
--      + 기존 행 같은 함수로 채움 + 인덱스 (service_domain, created_at DESC).
--      판정 (코드·마이그레이션에서 확인한 실제 reference_type 값 — lib/support/support-reference-authority.ts SUPPORT_REFERENCE_TYPES):
--        COMMUNITY_POST · COMMUNITY_COMMENT · COMMUNITY_REPORT · COMMUNITY_SANCTION (그리고 앞으로 생길 COMMUNITY_* · MOIM*) → 'community'
--        TRADE_POST · TRADE_CHAT_ROOM · TRADE_SANCTION (TRADE_*)                                                          → 'trade'
--        POINT_CHARGE_REQUEST  → 참조한 충전 신청의 service_domain (NULL 이면 NULL)
--        POINT_PROMOTION_ORDER → 참조한 홍보 주문의 domain (계산 열 support_case_promotion_domain 과 같은 규칙, 'community'/'trade' 만)
--        그 외 참조(GIFT_INSTANCE · STORE_ORDER · STORE_PRODUCT · AD_CAMPAIGN · DELIVERY_AD_CAMPAIGN · STORE_SETTLEMENT · FEED_AD_REQUEST ·
--          PLATFORM_POPUP_OWNER_REQUEST · BUSINESS_CASH_CHARGE_REQUEST · PARTNER_MEMBERSHIP · COIN_WITHDRAWAL_REQUEST) → NULL
--        참조로 정해지지 않고 category = 'TRADE'(거래 문의 카테고리) → 'trade', 그 외(참조 없는 REPORT 포함) → NULL
--      MOIM* 참조 종류는 현재 코드·마이그레이션에 없다(확인) — 생기면 같은 규칙으로 'community'.
--   7. iOS Apple 결제 충전도 같은 표시: apple_iap_transactions.service_domain 칸(준비 요청이 서버에서 허용 목록으로 채움) +
--      AFTER UPDATE OF point_charge_request_id 트리거가 지급 때 만들어진 충전 신청으로 옮김 (비어 있을 때만).
--      Apple 지급 함수(apple_iap_prepare·apple_iap_credit)는 바꾸지 않는다 — 결제 경로 본문 무변경.
--   8. point_charge_requests.service_domain 이 바뀌면(Apple 지급 때 옮김 등) 그 충전을 참조한 문의(reference_type POINT_CHARGE_REQUEST ·
--      reference_id = 충전 id 문자)의 service_domain 을 같은 판정 함수로 다시 계산하는 AFTER UPDATE 트리거
--      (support_cases 쪽 트리거는 참조 칸이 바뀔 때만 돌아, 충전 쪽 변경을 따라가지 못했다 — 재감사 6).
--   함수 본문은 ASCII 만 (설명은 함수 밖 주석). 파일 전체 = 한 트랜잭션 (BEGIN … COMMIT).
--   6. admin_point_ledger_domain_page 재정의 (최신 정의 20271104180000 P-6 복사) — p_domain = 'community' 일 때
--      admin_manual 줄은 service_domain = 'community' 인 것만 센다. 다른 유형·다른 도메인은 그대로.
--
-- 권한: 새 함수는 service_role 만 EXECUTE(트리거 함수는 EXECUTE 회수). 재정의 함수는 기존과 같은 REVOKE/GRANT.
-- 적용 순서: 운영 DB 적용 → 코드 반영 (코드는 새 칸·새 인자를 쓴다. 기존 코드는 새 DB 에서도 그대로 동작).
--
-- 롤백:
--   DROP TRIGGER IF EXISTS trg_point_charge_requests_support_domain_sync ON public.point_charge_requests;
--   DROP FUNCTION IF EXISTS public.point_charge_requests_support_domain_sync();
--   DROP TRIGGER IF EXISTS trg_apple_iap_transactions_copy_service_domain ON public.apple_iap_transactions;
--   DROP FUNCTION IF EXISTS public.apple_iap_copy_service_domain_to_charge();
--   ALTER TABLE public.apple_iap_transactions DROP COLUMN IF EXISTS service_domain;
--   DROP TRIGGER IF EXISTS trg_support_cases_service_domain ON public.support_cases;
--   DROP FUNCTION IF EXISTS public.support_cases_service_domain_trg();
--   DROP FUNCTION IF EXISTS public.support_case_service_domain_of(text, text, text);
--   DROP INDEX IF EXISTS public.support_cases_service_domain_created_idx;
--   DROP INDEX IF EXISTS public.point_charge_requests_service_domain_requested_idx;
--   ALTER TABLE public.support_cases DROP COLUMN IF EXISTS service_domain;
--   DROP FUNCTION IF EXISTS public.admin_adjust_user_points(uuid, integer, text, uuid, text, text);
--     → 20270521120600_community_admin_m7_admin_point_adjust.sql 의 5인자 함수·권한 다시 적용
--   DROP FUNCTION IF EXISTS public.admin_point_charge_requests_search_page(text[], text, integer, integer, text);
--     → 20270601165000_r7_point_charge_requests_search_page.sql 의 4인자 함수·권한 다시 적용
--   20271104180000_currency_stage4_period_sums.sql 의 admin_point_ledger_domain_page 본문 다시 적용
--   ALTER TABLE public.point_ledger DROP COLUMN IF EXISTS service_domain;
--   ALTER TABLE public.point_charge_requests DROP COLUMN IF EXISTS service_domain;

BEGIN;

-- ═══ 1·2. 충전 신청·원장 칸 ═════════════════════════════════════════════════
ALTER TABLE public.point_charge_requests
  ADD COLUMN IF NOT EXISTS service_domain text NULL;
ALTER TABLE public.point_charge_requests
  DROP CONSTRAINT IF EXISTS point_charge_requests_service_domain_check;
ALTER TABLE public.point_charge_requests
  ADD CONSTRAINT point_charge_requests_service_domain_check
  CHECK (service_domain IS NULL OR service_domain IN ('community', 'trade'));
COMMENT ON COLUMN public.point_charge_requests.service_domain IS
  '충전을 시작한 서비스: community = 정보 공유 상위노출 시트, trade = 거래 상위노출 시트, NULL = 모름(그 외·2026-12-02 이전 신청).';

CREATE INDEX IF NOT EXISTS point_charge_requests_service_domain_requested_idx
  ON public.point_charge_requests (service_domain, requested_at DESC)
  WHERE service_domain IS NOT NULL;

ALTER TABLE public.point_ledger
  ADD COLUMN IF NOT EXISTS service_domain text NULL;
ALTER TABLE public.point_ledger
  DROP CONSTRAINT IF EXISTS point_ledger_service_domain_check;
ALTER TABLE public.point_ledger
  ADD CONSTRAINT point_ledger_service_domain_check
  CHECK (service_domain IS NULL OR service_domain IN ('community', 'trade'));
COMMENT ON COLUMN public.point_ledger.service_domain IS
  '관리자 지급·회수(admin_manual)를 한 서비스 화면: community = 정보 공유, NULL = 모름·공통 화면. 다른 유형은 related_type 으로 판정.';

-- ═══ 3. 관리자 지급·회수 RPC — 선택 인자 p_service_domain ══════════════════
DROP FUNCTION IF EXISTS public.admin_adjust_user_points(uuid, integer, text, uuid, text);

CREATE OR REPLACE FUNCTION public.admin_adjust_user_points(
  p_user_id uuid,
  p_delta integer,
  p_description text,
  p_actor_id uuid,
  p_idempotency_key text,
  p_service_domain text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing record;
  v_sum integer;
  v_after integer;
  v_id uuid;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_user_id IS NULL OR p_actor_id IS NULL OR coalesce(p_delta, 0) = 0
     OR coalesce(length(trim(p_description)), 0) < 2
     OR coalesce(length(trim(p_idempotency_key)), 0) < 8
     OR (p_service_domain IS NOT NULL AND p_service_domain NOT IN ('community', 'trade')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'user_not_found');
  END IF;

  SELECT id, amount INTO v_existing
    FROM public.point_ledger
   WHERE related_type = 'admin_manual' AND idempotency_key = p_idempotency_key
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'ledger_id', v_existing.id,
      'balance_after', public.project_user_point_balance_from_ledger(p_user_id));
  END IF;

  v_sum := public.sum_user_point_ledger(p_user_id);
  IF p_delta < 0 AND v_sum < abs(p_delta) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_balance', 'balance', v_sum);
  END IF;
  v_after := v_sum + p_delta;

  INSERT INTO public.point_ledger
    (user_id, entry_type, amount, balance_after, related_type, related_id, description,
     actor_type, actor_id, idempotency_key, service_domain)
  VALUES
    (p_user_id, CASE WHEN p_delta > 0 THEN 'admin_credit' ELSE 'admin_debit' END, p_delta, v_after,
     'admin_manual', p_idempotency_key, left(trim(p_description), 500), 'admin', p_actor_id,
     p_idempotency_key, p_service_domain)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'ledger_id', v_id,
    'balance_before', v_sum,
    'balance_after', public.project_user_point_balance_from_ledger(p_user_id));
END;
$$;

REVOKE ALL ON FUNCTION public.admin_adjust_user_points(uuid, integer, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_user_points(uuid, integer, text, uuid, text, text) TO service_role;

-- ═══ 4. 충전 신청 텍스트 검색 — 선택 인자 p_service_domain ═════════════════
DROP FUNCTION IF EXISTS public.admin_point_charge_requests_search_page(text[], text, integer, integer);

CREATE OR REPLACE FUNCTION public.admin_point_charge_requests_search_page(
  p_statuses text[],
  p_q_pattern text,
  p_limit integer,
  p_offset integer,
  p_service_domain text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH params AS (
    SELECT nullif(coalesce(p_q_pattern, ''), '') AS q,
           LEAST(200, GREATEST(1, coalesce(p_limit, 50))) AS lim,
           GREATEST(0, coalesce(p_offset, 0)) AS off
  ),
  filtered AS (
    SELECT r.id, r.requested_at
      FROM public.point_charge_requests r
     CROSS JOIN params pr
     WHERE (p_statuses IS NULL OR r.request_status = ANY (p_statuses))
       AND (p_service_domain IS NULL OR r.service_domain = p_service_domain)
       AND (pr.q IS NULL
            OR r.depositor_name ILIKE pr.q
            OR r.user_id IN (SELECT p.id FROM public.profiles p WHERE p.nickname ILIKE pr.q))
  ),
  page AS (
    SELECT f.id, f.requested_at FROM filtered f
     ORDER BY f.requested_at DESC, f.id DESC
     LIMIT (SELECT lim FROM params)
    OFFSET (SELECT off FROM params)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'ids', coalesce((SELECT jsonb_agg(p.id ORDER BY p.requested_at DESC, p.id DESC) FROM page p), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_point_charge_requests_search_page(text[], text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_point_charge_requests_search_page(text[], text, integer, integer, text) TO service_role;

-- ═══ 5. 문의 서비스 구분 칸 · 판정 함수 · 트리거 · 기존 행 채움 ═══════════
ALTER TABLE public.support_cases
  ADD COLUMN IF NOT EXISTS service_domain text NULL;
ALTER TABLE public.support_cases
  DROP CONSTRAINT IF EXISTS support_cases_service_domain_check;
ALTER TABLE public.support_cases
  ADD CONSTRAINT support_cases_service_domain_check
  CHECK (service_domain IS NULL OR service_domain IN ('community', 'trade'));
COMMENT ON COLUMN public.support_cases.service_domain IS
  '문의 서비스 구분 (트리거 trg_support_cases_service_domain 만 씀): community = 정보 공유, trade = 거래, NULL = 그 외·모름.';

CREATE OR REPLACE FUNCTION public.support_case_service_domain_of(
  p_reference_type text,
  p_reference_id text,
  p_category text
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref text := upper(btrim(coalesce(p_reference_type, '')));
  v_uuid uuid;
  v_domain text;
BEGIN
  -- reference_id is text: look up by PK only when it is a UUID (no cast error otherwise).
  IF coalesce(p_reference_id, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_uuid := p_reference_id::uuid;
  END IF;

  IF v_ref LIKE 'COMMUNITY\_%' OR v_ref LIKE 'MOIM%' THEN
    RETURN 'community';
  ELSIF v_ref LIKE 'TRADE\_%' THEN
    RETURN 'trade';
  ELSIF v_ref = 'POINT_CHARGE_REQUEST' THEN
    IF v_uuid IS NOT NULL THEN
      SELECT r.service_domain INTO v_domain FROM public.point_charge_requests r WHERE r.id = v_uuid;
    END IF;
    RETURN CASE WHEN v_domain IN ('community', 'trade') THEN v_domain END;
  ELSIF v_ref = 'POINT_PROMOTION_ORDER' THEN
    IF v_uuid IS NOT NULL THEN
      SELECT o.domain INTO v_domain FROM public.point_promotion_orders o WHERE o.id = v_uuid;
    END IF;
    RETURN CASE WHEN v_domain IN ('community', 'trade') THEN v_domain END;
  ELSIF v_ref <> '' THEN
    RETURN NULL;
  END IF;

  IF upper(btrim(coalesce(p_category, ''))) = 'TRADE' THEN
    RETURN 'trade';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.support_case_service_domain_of(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_case_service_domain_of(text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.support_cases_service_domain_trg()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.service_domain := public.support_case_service_domain_of(NEW.reference_type, NEW.reference_id, NEW.category);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.support_cases_service_domain_trg() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_cases_service_domain ON public.support_cases;
CREATE TRIGGER trg_support_cases_service_domain
  BEFORE INSERT OR UPDATE OF reference_type, reference_id, category ON public.support_cases
  FOR EACH ROW EXECUTE FUNCTION public.support_cases_service_domain_trg();

-- 기존 행 채움 — 같은 판정 함수 (SET 목록에 판정 입력 칸이 없어 위 트리거는 돌지 않는다)
UPDATE public.support_cases s
   SET service_domain = public.support_case_service_domain_of(s.reference_type, s.reference_id, s.category)
 WHERE s.service_domain IS DISTINCT FROM public.support_case_service_domain_of(s.reference_type, s.reference_id, s.category);

CREATE INDEX IF NOT EXISTS support_cases_service_domain_created_idx
  ON public.support_cases (service_domain, created_at DESC)
  WHERE service_domain IS NOT NULL;

-- ═══ 7. Apple 결제 충전 — 준비 기록의 서비스 구분을 지급된 충전 신청으로 ═══
ALTER TABLE public.apple_iap_transactions
  ADD COLUMN IF NOT EXISTS service_domain text NULL;
ALTER TABLE public.apple_iap_transactions
  DROP CONSTRAINT IF EXISTS apple_iap_transactions_service_domain_check;
ALTER TABLE public.apple_iap_transactions
  ADD CONSTRAINT apple_iap_transactions_service_domain_check
  CHECK (service_domain IS NULL OR service_domain IN ('community', 'trade'));
COMMENT ON COLUMN public.apple_iap_transactions.service_domain IS
  'Point 충전을 시작한 서비스 (상위노출 시트에서 시작한 것만, /api/me/apple-iap/prepare 가 지급 전에 채움). 지급 때 point_charge_requests 로 옮김.';

CREATE OR REPLACE FUNCTION public.apple_iap_copy_service_domain_to_charge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.point_charge_requests
     SET service_domain = NEW.service_domain
   WHERE id = NEW.point_charge_request_id
     AND service_domain IS NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.apple_iap_copy_service_domain_to_charge() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_apple_iap_transactions_copy_service_domain ON public.apple_iap_transactions;
CREATE TRIGGER trg_apple_iap_transactions_copy_service_domain
  AFTER UPDATE OF point_charge_request_id ON public.apple_iap_transactions
  FOR EACH ROW
  WHEN (NEW.point_charge_request_id IS NOT NULL
        AND NEW.service_domain IS NOT NULL
        AND OLD.point_charge_request_id IS DISTINCT FROM NEW.point_charge_request_id)
  EXECUTE FUNCTION public.apple_iap_copy_service_domain_to_charge();

-- ═══ 8. 충전 신청 서비스 구분이 바뀌면 그 충전을 참조한 문의도 다시 계산 ═══
-- 판정은 문의 트리거와 같은 support_case_service_domain_of 하나. 직접 SET service_domain 이라 문의 쪽 트리거(참조 칸 변경 때만)는 돌지 않는다.
CREATE OR REPLACE FUNCTION public.point_charge_requests_support_domain_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.support_cases s
     SET service_domain = public.support_case_service_domain_of(s.reference_type, s.reference_id, s.category)
   WHERE upper(btrim(coalesce(s.reference_type, ''))) = 'POINT_CHARGE_REQUEST'
     AND lower(btrim(coalesce(s.reference_id, ''))) = NEW.id::text
     AND s.service_domain IS DISTINCT FROM
         public.support_case_service_domain_of(s.reference_type, s.reference_id, s.category);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.point_charge_requests_support_domain_sync() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_point_charge_requests_support_domain_sync ON public.point_charge_requests;
CREATE TRIGGER trg_point_charge_requests_support_domain_sync
  AFTER UPDATE OF service_domain ON public.point_charge_requests
  FOR EACH ROW
  WHEN (OLD.service_domain IS DISTINCT FROM NEW.service_domain)
  EXECUTE FUNCTION public.point_charge_requests_support_domain_sync();

-- ═══ 6. 도메인별 포인트 원장 페이지 — 정보 공유 관리자 지급은 service_domain = 'community' 만 ═══
-- 본문 = 20271104180000_currency_stage4_period_sums.sql P-6 그대로 + filtered 에 조건 1줄
--   (정보 공유: 관리자 지급·회수는 정보 공유 화면에서 기록한 줄 service_domain = 'community' 만 · 다른 도메인은 그대로).
-- P-6: 보류 줄의 대상 id 를 uuid 로 한 번만 바꿔 보류 표의 uuid 열과 바로 비교(인덱스 사용). 본문은 ASCII 만 — 설명은 여기.
CREATE OR REPLACE FUNCTION public.admin_point_ledger_domain_page(
  p_domain text,
  p_related_types text[],
  p_user_id uuid,
  p_entry_type text,
  p_from timestamptz,
  p_to timestamptz,
  p_limit integer,
  p_offset integer
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH params AS (
    SELECT ARRAY(SELECT t FROM unnest(coalesce(p_related_types, ARRAY[]::text[])) t WHERE t <> 'promotion_order') AS plain,
           ('promotion_order' = ANY (coalesce(p_related_types, ARRAY[]::text[]))) AS with_promo,
           nullif(btrim(coalesce(p_entry_type, '')), '') AS entry_type,
           LEAST(100, GREATEST(1, coalesce(p_limit, 50))) AS lim,
           GREATEST(0, coalesce(p_offset, 0)) AS off
  ),
  promo_orders AS (
    SELECT o.id FROM public.point_promotion_orders o
     CROSS JOIN params pr
     WHERE pr.with_promo AND o.domain = p_domain
  ),
  promo_related AS (
    SELECT po.id::text AS rid FROM promo_orders po
    UNION ALL SELECT 'hold:' || po.id::text FROM promo_orders po
    UNION ALL SELECT 'capture:' || po.id::text FROM promo_orders po
    UNION ALL
    SELECT 'release:' || h.id::text FROM public.promotion_point_holds h
     WHERE h.promotion_order_id IN (SELECT po.id FROM promo_orders po)
  ),
  filtered AS (
    SELECT l.*
      FROM public.point_ledger l
     CROSS JOIN params pr
     WHERE (l.related_type = ANY (pr.plain)
            OR (pr.with_promo AND l.related_type = 'promotion_order'
                AND l.related_id IN (SELECT rid FROM promo_related)))
       AND (p_user_id IS NULL OR l.user_id = p_user_id)
       AND (pr.entry_type IS NULL OR l.entry_type = pr.entry_type)
       AND (p_from IS NULL OR l.created_at >= p_from)
       AND (p_to IS NULL OR l.created_at < p_to)
       AND NOT (p_domain = 'community' AND l.related_type = 'admin_manual' AND l.service_domain IS DISTINCT FROM 'community')
  ),
  page AS (
    SELECT f.* FROM filtered f
     ORDER BY f.created_at DESC, f.id DESC
     LIMIT (SELECT lim FROM params)
    OFFSET (SELECT off FROM params)
  ),
  kinded AS (
    SELECT lower(btrim(coalesce(f.entry_type, ''))) AS entry_type,
           coalesce(f.related_type, '') AS related_type,
           f.amount,
           (lower(btrim(coalesce(f.entry_type, ''))) = 'ad_hold' AND CASE f.related_type
              WHEN 'promotion_order' THEN EXISTS (
                SELECT 1 FROM public.promotion_point_holds h
                 WHERE h.promotion_order_id = f.hold_ref_uuid
                   AND lower(h.status) IN ('captured', 'charged'))
              WHEN 'feed_ad_request' THEN EXISTS (
                SELECT 1 FROM public.feed_ad_point_holds h
                 WHERE h.request_id = f.hold_ref_uuid
                   AND lower(h.status) IN ('captured', 'charged'))
              WHEN 'trade_post_ad' THEN EXISTS (
                SELECT 1 FROM public.trade_ad_point_holds h
                 WHERE h.trade_post_ad_id = f.hold_ref_uuid
                   AND lower(h.status) IN ('captured', 'charged'))
              ELSE false
            END) AS hold_captured
      FROM (
        SELECT f0.*,
               CASE WHEN regexp_replace(coalesce(f0.related_id, ''), '^hold:', '')
                         ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    THEN regexp_replace(coalesce(f0.related_id, ''), '^hold:', '')::uuid
               END AS hold_ref_uuid
          FROM filtered f0
      ) f
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'sums', (
      SELECT jsonb_build_object(
               'count', count(*),
               'amount_in', coalesce(sum(f.amount) FILTER (WHERE f.amount >= 0), 0),
               'amount_out', coalesce(sum(f.amount) FILTER (WHERE f.amount < 0), 0))
        FROM filtered f
    ),
    'sums_by_kind', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'entry_type', g.entry_type,
               'related_type', g.related_type,
               'hold_captured', g.hold_captured,
               'amount_in', g.amount_in,
               'amount_out', g.amount_out,
               'count', g.n) ORDER BY g.entry_type, g.related_type, g.hold_captured)
        FROM (
          SELECT k.entry_type, k.related_type, k.hold_captured,
                 coalesce(sum(k.amount) FILTER (WHERE k.amount >= 0), 0) AS amount_in,
                 coalesce(sum(k.amount) FILTER (WHERE k.amount < 0), 0) AS amount_out,
                 count(*) AS n
            FROM kinded k
           GROUP BY k.entry_type, k.related_type, k.hold_captured
        ) g
    ), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC, p.id DESC) FROM page p), '[]'::jsonb)
  );
$$;


REVOKE ALL ON FUNCTION public.admin_point_ledger_domain_page(text, text[], uuid, text, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_point_ledger_domain_page(text, text[], uuid, text, timestamptz, timestamptz, integer, integer) TO service_role;

COMMIT;
