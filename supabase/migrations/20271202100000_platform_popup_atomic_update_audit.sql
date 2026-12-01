-- 20271202100000_platform_popup_atomic_update_audit.sql
-- Ads full audit 2026-12-01 section 1 (popup), Owner "follow the recommended option" 2026-12-01.
-- Written as a file only; production apply needs Owner approval.
--
-- Part 1  admin_platform_popup_apply_update(p_campaign_id, p_patch, p_surfaces)
--         The admin popup writer replaced surfaces (delete -> insert) and then updated the campaign row
--         (incl. the revert to pending_review) as separate requests. An insert failure left a live popup with
--         zero surfaces (gone from the app); a campaign update failure left new surfaces on an approved row.
--         Now one call = one transaction: lock the campaign row, replace surfaces (when given), apply the patch.
--         Patch keys are column names; only the whitelisted columns below are written.
-- Part 2  platform_popup_campaigns / platform_popup_campaign_surfaces change audit for writes made outside the
--         app API (no PostgREST JWT claims, e.g. SQL editor / MCP). App writes already append audit_logs rows
--         (admin-campaign-writer), so they are skipped here to avoid duplicates.
--         Found: 2026-12-01 15:00 PHT four live popups were edited by direct SQL with no audit row.
-- Function bodies are ASCII only. Rollback: supabase/rollback/20271202100000_platform_popup_atomic_update_audit_rollback.sql

BEGIN;

-- ---------------------------------------------------------------------------------------------------------------
-- Part 1
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_platform_popup_apply_update(
  p_campaign_id uuid,
  p_patch jsonb,
  p_surfaces text[] DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.platform_popup_campaigns;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_bad text;
BEGIN
  SELECT * INTO v_row FROM public.platform_popup_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT k INTO v_bad
  FROM jsonb_object_keys(v_patch) AS k
  WHERE k NOT IN (
    'name', 'priority', 'timezone', 'start_at', 'end_at', 'suppression_mode', 'suppression_duration_seconds',
    'presentation_type', 'frequency_mode', 'audience_mode', 'audience_user_ids', 'cta_type', 'cta_target',
    'external_url', 'cta_label', 'title', 'body', 'queue_class', 'auto_dismiss_seconds', 'cta_bg_color',
    'cta_text_color', 'list_store_ids', 'tooltip_anchor', 'status', 'approval_status', 'approved_by',
    'approved_at', 'updated_at'
  )
  LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'patch_key_not_allowed: %', v_bad USING ERRCODE = '22023';
  END IF;

  IF p_surfaces IS NOT NULL THEN
    IF coalesce(array_length(p_surfaces, 1), 0) = 0 THEN
      RAISE EXCEPTION 'surface_required' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.platform_popup_campaign_surfaces WHERE campaign_id = p_campaign_id;
    INSERT INTO public.platform_popup_campaign_surfaces (campaign_id, surface)
    SELECT p_campaign_id, s FROM (SELECT DISTINCT unnest(p_surfaces) AS s) AS d;
  END IF;

  IF v_patch <> '{}'::jsonb THEN
    v_row := jsonb_populate_record(v_row, v_patch);
    UPDATE public.platform_popup_campaigns SET
      name = v_row.name,
      priority = v_row.priority,
      timezone = v_row.timezone,
      start_at = v_row.start_at,
      end_at = v_row.end_at,
      suppression_mode = v_row.suppression_mode,
      suppression_duration_seconds = v_row.suppression_duration_seconds,
      presentation_type = v_row.presentation_type,
      frequency_mode = v_row.frequency_mode,
      audience_mode = v_row.audience_mode,
      audience_user_ids = v_row.audience_user_ids,
      cta_type = v_row.cta_type,
      cta_target = v_row.cta_target,
      external_url = v_row.external_url,
      cta_label = v_row.cta_label,
      title = v_row.title,
      body = v_row.body,
      queue_class = v_row.queue_class,
      auto_dismiss_seconds = v_row.auto_dismiss_seconds,
      cta_bg_color = v_row.cta_bg_color,
      cta_text_color = v_row.cta_text_color,
      list_store_ids = v_row.list_store_ids,
      tooltip_anchor = v_row.tooltip_anchor,
      status = v_row.status,
      approval_status = v_row.approval_status,
      approved_by = v_row.approved_by,
      approved_at = v_row.approved_at,
      updated_at = v_row.updated_at
    WHERE id = p_campaign_id;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_platform_popup_apply_update(uuid, jsonb, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_platform_popup_apply_update(uuid, jsonb, text[]) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_platform_popup_apply_update(uuid, jsonb, text[]) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Part 2
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_popup_outside_app_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_claims text := nullif(current_setting('request.jwt.claims', true), '');
  v_target text;
BEGIN
  -- App API writes (PostgREST, any role) carry JWT claims and write their own audit rows.
  IF v_claims IS NOT NULL THEN
    RETURN NULL;
  END IF;
  -- NEW is NULL on DELETE and OLD is NULL on INSERT: read only the row that exists.
  IF TG_OP = 'DELETE' THEN
    v_target := CASE WHEN TG_TABLE_NAME = 'platform_popup_campaign_surfaces'
      THEN (to_jsonb(OLD) ->> 'campaign_id') ELSE (to_jsonb(OLD) ->> 'id') END;
  ELSE
    v_target := CASE WHEN TG_TABLE_NAME = 'platform_popup_campaign_surfaces'
      THEN (to_jsonb(NEW) ->> 'campaign_id') ELSE (to_jsonb(NEW) ->> 'id') END;
  END IF;
  INSERT INTO public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json)
  VALUES (
    'system',
    NULL,
    'platform_popup_campaign',
    v_target,
    'platform_popup.outside_app_' || lower(TG_OP) || '.' || TG_TABLE_NAME,
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END,
    CASE WHEN TG_OP IN ('UPDATE', 'INSERT') THEN to_jsonb(NEW) END
  );
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_platform_popup_campaigns_outside_app_audit ON public.platform_popup_campaigns;
CREATE TRIGGER trg_platform_popup_campaigns_outside_app_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_popup_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.platform_popup_outside_app_audit();

DROP TRIGGER IF EXISTS trg_platform_popup_campaign_surfaces_outside_app_audit ON public.platform_popup_campaign_surfaces;
CREATE TRIGGER trg_platform_popup_campaign_surfaces_outside_app_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_popup_campaign_surfaces
  FOR EACH ROW EXECUTE FUNCTION public.platform_popup_outside_app_audit();

COMMIT;
