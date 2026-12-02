-- 20271202140000_delivery_ad_click_internal_path.sql
-- Ads full audit 2026-12-01 (DIPICK): clicks on store-less operator delivery banners were never recorded.
-- The app sent destination_type store_detail + empty destination id -> uuid cast failed in the RPC call.
-- Now: destination_type 'internal_path' (in-app path: event / delivery screen) with destination_id NULL.
-- Store destinations (store_detail / store_menu / store_promotion) still require destination_id (unchanged).
-- Production check 2026-12-02: delivery_ad_click_events = 0 rows, store_banner_ad_campaigns = 0 rows,
--   function body = 20271107200006 (md5 16c356fbf0cf33a75e5a041c986d348a).
-- Function body is ASCII only. Rollback: supabase/rollback/20271202140000_delivery_ad_click_internal_path_rollback.sql

ALTER TABLE public.delivery_ad_click_events ALTER COLUMN destination_id DROP NOT NULL;

ALTER TABLE public.delivery_ad_click_events DROP CONSTRAINT IF EXISTS delivery_ad_click_events_destination_type_check;
ALTER TABLE public.delivery_ad_click_events ADD CONSTRAINT delivery_ad_click_events_destination_type_check CHECK (
  (destination_type IN ('store_detail', 'store_menu', 'store_promotion') AND destination_id IS NOT NULL)
  OR (destination_type = 'internal_path' AND destination_id IS NULL)
);

CREATE OR REPLACE FUNCTION public.delivery_ad_record_click(p_event_id text, p_impression_event_id uuid, p_campaign_id uuid, p_product_kind text, p_creative_id uuid, p_inventory_id uuid, p_store_id uuid, p_surface text, p_placement_index integer, p_viewer_session_hash text, p_destination_type text, p_destination_id uuid, p_attribution_bridge_key text, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF length(trim(coalesce(p_event_id, ''))) = 0
     OR p_campaign_id IS NULL
     OR p_product_kind NOT IN ('store_sponsored', 'banner')
     OR p_destination_type IS NULL
     OR p_destination_type NOT IN ('store_detail', 'store_menu', 'store_promotion', 'internal_path')
     OR (p_destination_type <> 'internal_path' AND p_destination_id IS NULL)
     OR (p_destination_type = 'internal_path' AND (p_destination_id IS NOT NULL OR p_product_kind <> 'banner'))
     OR length(trim(coalesce(p_viewer_session_hash, ''))) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payload');
  END IF;

  INSERT INTO public.delivery_ad_click_events (
    event_id, impression_event_id, campaign_id, product_kind, creative_id, inventory_id,
    store_id, surface, placement_index, viewer_session_hash, destination_type, destination_id,
    attribution_bridge_key, occurred_at
  ) VALUES (
    p_event_id, p_impression_event_id, p_campaign_id, p_product_kind, p_creative_id, p_inventory_id,
    p_store_id, p_surface, coalesce(p_placement_index, 0), p_viewer_session_hash,
    p_destination_type, p_destination_id, nullif(trim(coalesce(p_attribution_bridge_key, '')), ''),
    coalesce(p_occurred_at, now())
  )
  ON CONFLICT (event_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.delivery_ad_click_events WHERE event_id = p_event_id;
    RETURN jsonb_build_object('ok', true, 'deduped', true, 'id', v_id);
  END IF;

  RETURN jsonb_build_object('ok', true, 'deduped', false, 'id', v_id);
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'error', 'db_error', 'detail', SQLERRM);
END;
$function$;

REVOKE ALL ON FUNCTION public.delivery_ad_record_click(text, uuid, uuid, text, uuid, uuid, uuid, text, integer, text, text, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delivery_ad_record_click(text, uuid, uuid, text, uuid, uuid, uuid, text, integer, text, text, uuid, text, timestamptz) TO service_role;
