-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-12 — 쓰기만 하고 읽지 않는 설정 행 삭제
--
-- admin_settings.store_delivery_alert_sound 는 소리 SSOT 저장 때 미러로 쓰기만 했다
-- (lib/notifications/notification-sound-legacy-mirror.ts — 같은 PR 에서 미러 쓰기 제거).
-- 오너 주문 알림음은 SSOT 소리 매핑으로 재생하고(lib/business/store-order-alert-sound.ts), 이 행을 읽는
-- /api/app/store-delivery-alert-sound 를 부르는 화면·앱 코드는 없다(2026-12-04 저장소 검색).
-- 운영 12-04 읽기 전용 확인: 행 1개(마지막 수정 2026-07-13) · DB 함수 본문 참조 0.
-- 되돌리기: 소리 SSOT 화면에서 오너 주문 알림음을 다시 저장해도 이 행은 생기지 않는다(미러 제거) — 필요하면 값 백업에서 INSERT.
--   지운 값: {"url": ".../store-order-sounds/_admin/notification-sound-ssot/fab761ae-44a6-45a4-9a11-587d1eb253c0.mp3"}

delete from public.admin_settings
 where key = 'store_delivery_alert_sound';
