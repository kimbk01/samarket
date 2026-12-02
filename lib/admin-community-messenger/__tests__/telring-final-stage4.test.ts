/**
 * telRING 최종 감사 4단계 — DB 보강 (Owner 「4단계 DB 보강 진행해라」 2026-12-03).
 * DB 함수의 실제 동작은 운영 DB 되돌림 시험(2026-12-03 01:5x PHT)으로 확인, 여기서는 마이그레이션·앱 연결 구조 확인.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const MIG = read("supabase/migrations/20271203010000_telring_admin_db_hardening.sql");

describe("A8 채팅 이용 제한 — 동시 요청에도 1건", () => {
  it("DB 함수가 회원별 잠금 뒤 유효 제한을 확인하고 넣는다", () => {
    expect(MIG).toContain("CREATE OR REPLACE FUNCTION public.admin_apply_chat_ban(");
    expect(MIG).toContain("pg_advisory_xact_lock(hashtextextended('chat_ban:' || p_user_id::text, 0))");
    expect(MIG.indexOf("pg_advisory_xact_lock")).toBeLessThan(MIG.indexOf("'already_restricted'"));
  });
  it("앱 걸기는 DB 함수로, 해제는 그 회원의 유효 제한 전부", () => {
    const ban = read("lib/admin-community-messenger/admin-chat-ban.ts");
    expect(ban).toContain('sb.rpc("admin_apply_chat_ban"');
    expect(ban).not.toContain('.from("sanctions")\n    .insert(');
    expect(ban).toMatch(/\.eq\("user_id", row\.user_id\)\s*\.eq\("sanction_type", CHAT_BAN_SANCTION_TYPE\)/);
  });
});

describe("A9 신고 처리 + 제재 = 한 트랜잭션", () => {
  it("DB 함수가 신고 잠금·상태 확인 뒤 제재를 묶고, 실패면 블록 전체를 되돌린다", () => {
    expect(MIG).toContain("CREATE OR REPLACE FUNCTION public.admin_cm_report_settle(");
    expect(MIG).toContain("FROM public.community_messenger_reports WHERE id = p_report_id FOR UPDATE");
    expect(MIG).toContain("EXCEPTION WHEN raise_exception THEN");
    expect(MIG).toContain("RAISE EXCEPTION 'room_deleted'");
  });
  it("앱은 DB 함수로 처리하고 예전 「되돌리기 갱신」은 없다", () => {
    const cas = read("lib/admin-community-messenger/admin-chat-moderation-cas.ts");
    expect(cas).toContain('sb.rpc("admin_cm_report_settle"');
    expect(cas).not.toContain("제재 묶음이 실패하면 신고를 처리 전 상태로 되돌려");
  });
});

describe("A10 관리자 방 삭제 = 앱 방장 삭제와 같은 처리", () => {
  it("삭제 표시 + 초대 링크 닫기 + 대기 참여 요청 거절", () => {
    expect(MIG).toContain("CREATE OR REPLACE FUNCTION public.admin_cm_delete_private_group(");
    expect(MIG).toContain("UPDATE public.community_messenger_group_invite_links");
    expect(MIG).toContain("SET status = 'rejected'");
    expect(read("lib/admin-community-messenger/admin-room-manage.ts")).toContain('sb.rpc("admin_cm_delete_private_group"');
  });
});

describe("B8 색인·권한", () => {
  it("색인 2개는 쓰기 잠금 없이(CONCURRENTLY) 따로", () => {
    const idx = read("supabase/migrations/20271203010100_telring_admin_indexes_concurrently.sql");
    expect(idx).toContain("CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cm_call_sessions_created_at_desc");
    expect(idx).toContain("ON public.community_messenger_call_sessions (created_at DESC, id DESC)");
    expect(idx).toContain("ON public.audit_logs (action, created_at DESC)");
    expect(MIG).not.toContain("CREATE INDEX");
  });
  it("재감사: 제한 대상 회원 확인·삭제 시 미처리 신고 확인·복구 함수", () => {
    expect(MIG).toContain("NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id)");
    expect(MIG).toContain("'room_has_open_reports'");
    expect(MIG).toContain("CREATE OR REPLACE FUNCTION public.admin_cm_restore_private_group(");
    expect(read("lib/admin-community-messenger/admin-room-manage.ts")).toContain('sb.rpc("admin_cm_restore_private_group"');
  });
  it("새 함수 4개 모두 service_role 전용", () => {
    for (const fn of ["admin_apply_chat_ban", "admin_cm_report_settle", "admin_cm_delete_private_group", "admin_cm_restore_private_group"]) {
      expect(MIG).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM anon, authenticated;`));
      expect(MIG).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO service_role;`));
    }
  });
});
