-- 알림 › 발송 내역 — 매장 공지로 나간 알림 행 읽기용 부분 인덱스 (알림 2단계 · 2026-12-03)
-- 발송 내역이 감사 기록 숫자 대신 실제 알림 행(받은·읽음·푸시)을 읽는다:
--   notification_events where dedupe_key like 'admin:owner_announcement:%' order by created_at desc
-- 맞는 인덱스가 없으면 요청마다 표 전체를 읽는다(시험 푸시·앱 업데이트 부분 인덱스와 같은 모양).
create index if not exists notification_events_owner_announcement_created_idx
  on public.notification_events using btree (created_at desc)
  where dedupe_key like 'admin:owner_announcement:%';
