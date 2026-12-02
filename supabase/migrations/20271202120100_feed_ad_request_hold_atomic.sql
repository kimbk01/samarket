-- 20271202120100_feed_ad_request_hold_atomic.sql
-- Ads full audit 2026-12-01 (money), Owner "follow the recommended option" 2026-12-01. File only; production apply needs Owner approval.
--
-- Part 1  One member = one pending banner request, enforced by the database.
--         The route checked open requests and then inserted with no lock or constraint: two concurrent POSTs with different
--         idempotency keys created two requests and two point holds. A partial unique index on pending_review rows makes the
--         second insert fail (23505) -> the route answers 409 current_banner_exists. Production feed_ad_requests had 0 rows
--         on 2026-12-02, so the index builds without conflicts.
-- Part 2  member_feed_ad_request_hold(p_user_id, p_request_id, p_amount, p_description)
--         Point spend (spend_user_points) + hold row + request.hold_id in one transaction. Before: three separate requests with a
--         compensating credit on failure; if the compensation failed too, the request was deleted and the debit stayed.
-- ASCII only. Rollback: supabase/rollback/20271202120100_feed_ad_request_hold_atomic_rollback.sql

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS feed_ad_requests_one_pending_per_user_uidx
  ON public.feed_ad_requests (user_id)
  WHERE status = 'pending_review';

CREATE OR REPLACE FUNCTION public.member_feed_ad_request_hold(
  p_user_id uuid,
  p_request_id uuid,
  p_amount integer,
  p_description text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_req record;
  v_spend jsonb;
  v_hold uuid;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_amount IS NULL OR p_amount < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
  END IF;

  SELECT id, user_id, status, hold_id INTO v_req
    FROM public.feed_ad_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_req.user_id IS DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_not_found');
  END IF;
  IF v_req.status IS DISTINCT FROM 'pending_review' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_holdable', 'status', v_req.status);
  END IF;
  IF v_req.hold_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'hold_id', v_req.hold_id);
  END IF;
  IF p_amount = 0 THEN
    RETURN jsonb_build_object('ok', true, 'hold_id', NULL);
  END IF;

  v_spend := public.spend_user_points(
    p_user_id, p_amount, 'ad_hold', 'feed_ad_request', 'hold:' || p_request_id::text,
    left(coalesce(p_description, ''), 500), 'system'
  );
  IF coalesce((v_spend ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', coalesce(v_spend ->> 'error', 'point_mutation_failed'));
  END IF;

  INSERT INTO public.feed_ad_point_holds (user_id, request_id, amount, status)
  VALUES (p_user_id, p_request_id, p_amount, 'held')
  RETURNING id INTO v_hold;

  UPDATE public.feed_ad_requests SET hold_id = v_hold WHERE id = p_request_id;

  RETURN jsonb_build_object('ok', true, 'hold_id', v_hold);
END;
$function$;

REVOKE ALL ON FUNCTION public.member_feed_ad_request_hold(uuid, uuid, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_feed_ad_request_hold(uuid, uuid, integer, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_feed_ad_request_hold(uuid, uuid, integer, text) TO service_role;

COMMIT;
