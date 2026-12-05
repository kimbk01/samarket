-- 디픽 감사 2026-12-05 A12: 앱이 읽지 않는 광고 설정 정리 (삭제 없음 · 표시만).
-- - store_ad_placements: 코드·DB 함수 참조 0 → 비활성 표시 (운영 8행)
-- - delivery_ad_runtime_settings.sample_mode_enabled: 읽는 코드 0
-- - delivery_ad_inventories.max_active_campaigns: 읽는 코드 0 (scripts/prod-schema-drift/required-objects.json 필수 컬럼 → 삭제하지 않음)
-- 롤백: UPDATE public.store_ad_placements SET is_active = true; (적용 전 운영 8행 전부 true 였음 · 2026-12-05 조회)
UPDATE public.store_ad_placements SET is_active = false, updated_at = now() WHERE is_active;
COMMENT ON TABLE public.store_ad_placements IS 'DEPRECATED 2026-12-05 — 앱이 읽지 않음. 지면 정의 = delivery_ad_inventories + lib/ads/banner-placement-capacity-ssot.ts';
COMMENT ON TABLE public.delivery_ad_runtime_settings IS 'DEPRECATED 2026-12-05 — sample_mode_enabled 를 읽는 코드 없음. 샘플 표시는 stores.store_kind 로 판정';
COMMENT ON COLUMN public.delivery_ad_inventories.max_active_campaigns IS 'NOT READ 2026-12-05 — 수용량 단일 정의 = lib/ads/banner-placement-capacity-ssot.ts (값 동일 유지)';
