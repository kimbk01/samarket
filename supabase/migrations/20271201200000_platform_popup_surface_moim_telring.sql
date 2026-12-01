-- 진입 팝업 영역에 'MOIM'(모임 `/moim`)·'TELRING'(telRING 목록 `/community-messenger`) 추가
-- (Owner 2026-12-01 「정보공유, 마켓, 모임, 배달, 텔링, 매장 어드민 … 어드민에서 선택」 · 설계 docs/audit/popup-entry-per-domain-design-v4-2026-12-01.md).
-- 기존 값은 그대로, 허용값만 늘린다. 통화 화면·대화방은 앱 코드에서 계속 가린다.
-- 롤백: supabase/rollback/20271201200000_platform_popup_surface_moim_telring_rollback.sql

ALTER TABLE public.platform_popup_campaign_surfaces
  DROP CONSTRAINT IF EXISTS platform_popup_campaign_surfaces_surface_check;

ALTER TABLE public.platform_popup_campaign_surfaces
  ADD CONSTRAINT platform_popup_campaign_surfaces_surface_check
  CHECK (surface IN (
    'GLOBAL',
    'HOME',
    'COMMUNITY',
    'MOIM',
    'TRADE',
    'DELIVERY',
    'TELRING',
    'DELIVERY_OWNER',
    'ADMIN',
    'MYPAGE'
  ));
