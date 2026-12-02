/**
 * telRING 최종 감사 3단계 — 정리 (Owner 「진행」 2026-12-02 · `docs/audit/telring-final-audit-2026-12-02.md` §2 3단계).
 * 동작 변화 없음 — 구조 확인.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adminCallDurationSeconds } from "@/lib/admin/chat-admin/format-call-duration";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("C1·C3·C6 판정 단일화", () => {
  const svc = read("lib/admin-community-messenger/service.ts");
  it("C1 방 상세 제한 조회는 채팅 이용 제한 상수 사용", () => {
    expect(svc).toContain("sanction_type.eq.${CHAT_BAN_SANCTION_TYPE},scope.eq.${CHAT_BAN_SCOPE}");
    expect(svc).not.toContain("sanction_type.eq.chat_ban,scope.eq.platform");
  });
  it("C3 상세 주문 찾는 순서 = 목록과 같이 방 연결 칸 먼저, 키 id 나중", () => {
    const fk = svc.indexOf('.eq("community_messenger_room_id", room.id)\n            .limit(1)\n            .maybeSingle()');
    const byKey = svc.indexOf('.eq("id", domainRef.storeOrderId)');
    expect(fk).toBeGreaterThan(0);
    expect(byKey).toBeGreaterThan(fk);
  });
  it("C6 통화 시간 계산 = 공용 함수 하나", () => {
    expect(adminCallDurationSeconds("2026-12-02T00:00:00Z", "2026-12-02T00:08:53Z")).toBe(533);
    expect(adminCallDurationSeconds(null, "2026-12-02T00:00:00Z")).toBeNull();
    expect(adminCallDurationSeconds("2026-12-02T00:00:10Z", "2026-12-02T00:00:00Z")).toBe(0);
    expect(svc).toContain("adminCallDurationSeconds(answered, ended)");
    expect(read("lib/admin-community-messenger/list-admin-call-sessions.ts")).toContain("adminCallDurationSeconds(answered, ended)");
  });
});

describe("C7·C8·C10 안 쓰는 코드·문구·경로 목록", () => {
  it("C7 호출처 없는 대시보드 함수·옛 목록 다른 모드 분기 삭제", () => {
    expect(read("lib/admin-community-messenger/service.ts")).not.toContain("getAdminCommunityMessengerDashboard");
    const list = read("components/admin/chats/AdminChatListPage.tsx");
    expect(list).toContain('export type ChatListMode = "trade_legacy";');
    expect(list).not.toContain("blockSelectedTradeRooms");
    expect(list).not.toContain("parseAdminTradeChatDeepLink");
  });
  it("C8 지운 옛 문구 키가 카탈로그에 없다", () => {
    const cm = read("lib/i18n/catalog/admin-community-messenger.ts");
    for (const k of ["admin_cm_common_on", "admin_cm_ghost_audits_empty", "admin_cm_stat_active_calls", "admin_cm_action_block_room"]) {
      expect(cm, k).not.toContain(`${k}:`);
    }
    expect(read("lib/i18n/catalog/admin-telring-ssot.ts")).not.toContain("admin_telring_legacy_title:");
  });
  it("C10 경로 목록 — 없는 경로 빠짐, 새 경로 들어감", () => {
    const inv = JSON.parse(read("docs/admin/_generated-route-inventory.json")) as { apiRoutes: string[] };
    expect(inv.apiRoutes).not.toContain("/api/admin/community-messenger/overview");
    expect(inv.apiRoutes).not.toContain("/api/admin/community-messenger/rooms/[id]/ghost");
    expect(inv.apiRoutes).toContain("/api/admin/chat/restrictions");
    expect(inv.apiRoutes).toContain("/api/admin/chat/restrictions/[id]/lift");
  });
});
