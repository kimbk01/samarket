-- 20271202160000_platform_popup_last_impressions.sql
-- Ads full audit 2026-12-01 follow-up (Owner "진행" 2026-12-02): popup resolve request budget breach.
-- Request-budget watch 2026-12-02 09:00 PHT: /api/platform-popup/resolve 5.8 Supabase requests per call (budget 2.4).
-- One cause: the last impression per candidate campaign was read with one PostgREST request per campaign
-- (lib/platform-popup/load-popup-candidates.ts loadLastImpressions). Since 2026-12-01 four HOME popups are live,
-- so every resolve made four of these reads. This function returns the latest impression per campaign for one
-- viewer in a single call (same rule: per-campaign latest row, so a busy campaign cannot hide another one).
-- Read only. Uses index platform_popup_campaign_events_campaign_created_idx (campaign_id, created_at DESC).
-- Function body is ASCII only. Rollback: supabase/rollback/20271202160000_platform_popup_last_impressions_rollback.sql

CREATE OR REPLACE FUNCTION public.platform_popup_last_impressions(
  p_campaign_ids uuid[],
  p_user_id uuid,
  p_anonymous_device_key text
)
RETURNS TABLE (campaign_id uuid, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT c.id AS campaign_id, last_row.created_at
    FROM (SELECT DISTINCT unnest(p_campaign_ids) AS id LIMIT 50) AS c
    CROSS JOIN LATERAL (
      SELECT e.created_at
        FROM public.platform_popup_campaign_events e
       WHERE e.campaign_id = c.id
         AND e.event_type = 'impression'
         AND (
           (p_user_id IS NOT NULL AND e.user_id = p_user_id)
           OR (p_user_id IS NULL AND p_anonymous_device_key IS NOT NULL AND e.anonymous_device_key = p_anonymous_device_key)
         )
       ORDER BY e.created_at DESC
       LIMIT 1
    ) AS last_row;
$function$;

REVOKE ALL ON FUNCTION public.platform_popup_last_impressions(uuid[], uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.platform_popup_last_impressions(uuid[], uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_popup_last_impressions(uuid[], uuid, text) TO service_role;
