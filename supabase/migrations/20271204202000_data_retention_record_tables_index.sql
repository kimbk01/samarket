-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-7 결정 6 — insert 만 하는 기록 표 3개를 자료 정리 대상에 넣는다
--   phone_otp_delivery_events 90일 · chat_event_logs 90일 · launch_intro_events 180일
--   (표·기간 단일 정의 lib/data-retention/retention-policy.ts · 예약 작업 /api/cron/data-retention 이 created_at < 기한 으로 지움)
--
-- 운영 12-04 읽기 전용 확인:
--   phone_otp_delivery_events : created_at 색인 있음 · 나가는 FK user_id → auth.users ON DELETE SET NULL · 들어오는 FK 없음 · 트리거 없음
--   chat_event_logs           : created_at 색인 있음(idx_chat_event_logs_created) · FK 없음 · 트리거 없음
--   launch_intro_events       : created_at 색인 없음 → 정리 예약 작업의 「기한 지난 행 수」·삭제가 표 전체를 훑음 → 아래 색인 추가
--                               나가는 FK creative_id ON DELETE SET NULL · 들어오는 FK 없음 · 트리거 없음
--   세 표 모두 들어오는 FK 가 없어 행을 지워도 다른 표에 연쇄 삭제·SET NULL 이 생기지 않는다.

create index if not exists launch_intro_events_created_at_ret_idx
  on public.launch_intro_events (created_at);
