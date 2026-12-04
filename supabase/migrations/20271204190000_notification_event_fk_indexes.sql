-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-1
-- notification_events 를 참조하는 외래키(ON DELETE SET NULL) 칸에 색인이 없어
-- 알림 이벤트 1행 삭제·발송 내역 조회마다 표 전체를 훑었다 (운영 EXPLAIN Seq Scan 26,325행).
-- 기존 notification_deliveries_event_device_uidx 는 device_id IS NOT NULL 부분 색인이라 외래키 조회에 쓰이지 않는다.
-- 운영 적용은 CONCURRENTLY 로 별도 실행(트랜잭션 밖). 저장소 정의는 IF NOT EXISTS 로 같은 결과.
create index if not exists notification_deliveries_notification_event_id_idx
  on public.notification_deliveries (notification_event_id)
  where notification_event_id is not null;

create index if not exists admin_notification_campaign_targets_notification_event_id_idx
  on public.admin_notification_campaign_targets (notification_event_id)
  where notification_event_id is not null;
