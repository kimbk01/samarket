-- 디픽 파트너 P5 (2026-12-05 설계 docs/audit/dipick-audit-2026-12-05/design-partner.md SQL B)
-- 사장님 Partner 가입 신청(PENDING_REVIEW) 취소 — 낸 이용료 Cash 전액 환불.
-- 운영 현재 정의(2026-12-05 읽기 전용 조회)와 대조:
--   delivery_ad_canonical_bc_fundings: UNIQUE (product_kind, application_id), status IN ('SECURED','REFUNDED')
--   business_cash_ledger: idempotency_key UNIQUE, entry_kind 허용 목록에 PARTNER_REFUND, actor_type CHECK 없음, 추가만
--   delivery_ad_commercial_override_audit.entity_type 허용 목록에 partner_membership
--   반려 환불 business_cash_delivery_ad_refund 와 같은 멱등 키 'bc_refund:partner:<membership id>' → 반려·취소 겹쳐도 환불 1회
-- 상태 제약은 늘리지 않는다: 결과 = ENDED + period_start IS NULL + 감사 사유 owner_partner_withdraw

CREATE OR REPLACE FUNCTION public.owner_withdraw_partner_membership(
  p_store_id uuid,
  p_owner_user_id uuid,
  p_membership_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_store record;
  v_row public.delivery_ad_partner_memberships;
  v_after public.delivery_ad_partner_memberships;
  v_fund public.delivery_ad_canonical_bc_fundings;
  v_bal bigint;
  v_ledger uuid;
  v_refunded boolean := false;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_store_id IS NULL OR p_owner_user_id IS NULL OR p_membership_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- 같은 매장 가입 신청과 직렬화 (owner_apply_partner_membership 도 stores 행을 잠근다)
  SELECT id, owner_user_id INTO v_store FROM public.stores WHERE id = p_store_id FOR UPDATE;
  IF NOT FOUND OR v_store.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- 어드민 승인·반려(admin_partner_membership_decide)와 직렬화
  SELECT * INTO v_row FROM public.delivery_ad_partner_memberships WHERE id = p_membership_id FOR UPDATE;
  IF NOT FOUND OR v_row.store_id IS DISTINCT FROM p_store_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_row.status IS DISTINCT FROM 'PENDING_REVIEW' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'illegal_transition', 'status', v_row.status);
  END IF;

  -- 펀딩은 (product_kind, application_id) 고유 → 최대 1행. 상태는 SECURED|REFUNDED 둘뿐
  SELECT * INTO v_fund
  FROM public.delivery_ad_canonical_bc_fundings
  WHERE product_kind = 'partner' AND application_id = v_row.id
  FOR UPDATE;
  IF FOUND AND v_fund.status = 'SECURED' THEN
    PERFORM public.ensure_business_cash_account(v_fund.store_id);
    UPDATE public.business_cash_accounts
    SET balance_minor = balance_minor + v_fund.amount_minor, updated_at = now()
    WHERE store_id = v_fund.store_id
    RETURNING balance_minor INTO v_bal;

    INSERT INTO public.business_cash_ledger (
      store_id, entry_kind, direction, amount_minor, balance_after_minor,
      related_type, related_id, idempotency_key, actor_type, actor_user_id, meta
    ) VALUES (
      v_fund.store_id, 'PARTNER_REFUND', 'credit', v_fund.amount_minor, v_bal,
      'delivery_ad_canonical_bc_fundings', v_fund.id::text,
      'bc_refund:partner:' || v_row.id::text, 'owner', p_owner_user_id,
      jsonb_build_object('reason', 'owner_withdraw')
    ) RETURNING id INTO v_ledger;

    UPDATE public.delivery_ad_canonical_bc_fundings
    SET status = 'REFUNDED', refund_ledger_id = v_ledger, refunded_at = now(), updated_at = now()
    WHERE id = v_fund.id;
    v_refunded := true;
  END IF;
  -- 펀딩 없음(옛 행) 또는 이미 REFUNDED → 환불 없이 상태만 정리 (반려 함수의 funding_not_found 처리와 같음)

  UPDATE public.delivery_ad_partner_memberships
  SET status = 'ENDED', cancel_requested_at = now(), updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_after;

  INSERT INTO public.delivery_ad_commercial_override_audit (
    entity_type, entity_id, actor_user_id, reason, before_json, after_json
  ) VALUES (
    'partner_membership', v_row.id::text, p_owner_user_id, 'owner_partner_withdraw',
    jsonb_build_object('status', v_row.status),
    jsonb_build_object('status', v_after.status, 'refund', v_refunded, 'refund_ledger_id', v_ledger)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'membership', to_jsonb(v_after),
    'refund', v_refunded,
    'amount_minor', CASE WHEN v_refunded THEN v_fund.amount_minor ELSE 0 END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_withdraw_partner_membership(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_withdraw_partner_membership(uuid, uuid, uuid) TO service_role;

-- 롤백: DROP FUNCTION public.owner_withdraw_partner_membership(uuid, uuid, uuid);
