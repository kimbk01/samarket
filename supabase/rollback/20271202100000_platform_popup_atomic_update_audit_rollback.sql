-- Rollback for 20271202100000_platform_popup_atomic_update_audit.sql
BEGIN;
DROP TRIGGER IF EXISTS trg_platform_popup_campaigns_outside_app_audit ON public.platform_popup_campaigns;
DROP TRIGGER IF EXISTS trg_platform_popup_campaign_surfaces_outside_app_audit ON public.platform_popup_campaign_surfaces;
DROP FUNCTION IF EXISTS public.platform_popup_outside_app_audit();
DROP FUNCTION IF EXISTS public.admin_platform_popup_apply_update(uuid, jsonb, text[]);
COMMIT;
