-- telRING 최종 감사 4단계 B8 — 색인 2개 (Owner 「4단계 DB 보강 진행해라」 2026-12-03)
-- 쓰기 잠금이 없도록 CONCURRENTLY — 트랜잭션 안에서 실행할 수 없으므로 문장 하나씩 따로 실행한다.
-- 통화 기록·강제 종료 목록 정렬(list-admin-call-sessions.ts: created_at desc, id desc) · 감사 기록 action 조회.
-- 운영 크기(2026-12-02): call_sessions 7,432 · audit_logs 47,072
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cm_call_sessions_created_at_desc
  ON public.community_messenger_call_sessions (created_at DESC, id DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_audit_logs_action_created_at
  ON public.audit_logs (action, created_at DESC);
