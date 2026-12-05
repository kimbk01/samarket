-- 디픽 감사 2026-12-05 A10: ACTIVE 허용 근거를 고객 노출과 같은 정본 확보로만 (레거시 Stage 1 spend 제외).
-- 고객 노출(`load-delivery-ad-campaign-funding-status.ts`)·어드민 로더(`loadAdminReviewFundedKeys`)와 같은 기준.
-- 운영 레거시 SECURED 0건(2026-12-05 조회) → 동작 변화 없음.
-- CREATE OR REPLACE 는 기존 권한(20261201300001 revoke/grant)을 유지한다.
-- 롤백 = 20261201300000 의 이전 정의(레거시 spend SECURED 분기 포함)로 CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.delivery_ad_campaign_funding_allows_active(p_product_kind text, p_campaign_id uuid, p_campaign_source text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(p_campaign_source, 'OWNER_PAID') = 'DIBAY_FIRST_PARTY' THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.delivery_ad_canonical_bc_fundings f
    WHERE f.application_id = p_campaign_id
      AND f.product_kind = p_product_kind
      AND f.status = 'SECURED'
  );
END;
$function$;
