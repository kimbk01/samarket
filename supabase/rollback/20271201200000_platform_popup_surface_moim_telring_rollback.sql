-- 롤백: MOIM·TELRING 행이 있으면 먼저 지운다(그 캠페인은 다른 영역을 다시 골라야 함)
DELETE FROM public.platform_popup_campaign_surfaces WHERE surface IN ('MOIM', 'TELRING');

ALTER TABLE public.platform_popup_campaign_surfaces
  DROP CONSTRAINT IF EXISTS platform_popup_campaign_surfaces_surface_check;

ALTER TABLE public.platform_popup_campaign_surfaces
  ADD CONSTRAINT platform_popup_campaign_surfaces_surface_check
  CHECK (surface IN ('GLOBAL','HOME','COMMUNITY','TRADE','DELIVERY','DELIVERY_OWNER','ADMIN','MYPAGE'));
