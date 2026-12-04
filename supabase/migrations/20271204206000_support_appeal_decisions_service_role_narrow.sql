-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §1-9 — 이의제기 판정 기록 표의 서비스 역할 권한을 저장소 정의대로 좁힌다
--
-- 원인: 20271204120000_support_appeal_decisions.sql 은 「revoke all … from public, anon, authenticated」 뒤
--       「grant select, insert … to service_role」 만 했다. public 스키마의 기본 권한(default privileges)이 새 표를 만들 때
--       service_role 에 전부(arwdDxtm)를 이미 줬기 때문에, service_role 을 revoke 하지 않으면 grant 가 권한을 좁히지 못한다.
--       운영 12-04 읽기 전용 확인: relacl = {postgres=arwdDxtm/postgres, service_role=arwdDxtm/postgres}.
--       판정 기록은 한 번 쓰면 바뀌지 않아야 하는 감사 근거(앱은 admin_decide_support_appeal DB 함수로만 넣음 · 화면은 읽기만).
-- 수정: select·insert 외(update·delete·truncate·references·trigger)를 service_role 에서 회수.
-- 재발 방지 시험: lib/support/__tests__/audit-migration-service-role-grants.test.ts
--   (20271203*·20271204* 마이그레이션에서 public 표에 service_role 을 좁게 grant 하면 같은 범위 안에 service_role revoke 가 있어야 함).
-- 같은 성격의 archive.audit_logs_expired(ar)·archive.data_backups(arw)는 archive 스키마라 기본 권한이 없어 운영 권한이 정의와 같다(12-04 확인).

revoke update, delete, truncate, references, trigger on table public.support_appeal_decisions from service_role;
grant select, insert on table public.support_appeal_decisions to service_role;
