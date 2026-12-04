/**
 * telRING 최종 감사 2단계 — 호출 줄이기 (Owner 「진행」 2026-12-02 · `docs/audit/telring-final-audit-2026-12-02.md` §2 2단계).
 * 호출 수 변화는 구조 확인 (운영 실측 아님).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("B1 옛 거래 채팅 목록 — 방마다 건수 조회(N+1) 제거", () => {
  const src = read("app/api/admin/chats/route.ts");
  it("기본 경로는 방 묶음(120개)마다 방 id 만 읽어 센다", () => {
    expect(src).toContain('sb.from("product_chat_messages").select("product_chat_id").in("product_chat_id", idChunk)');
    expect(src).not.toContain("MESSAGE_COUNT_BATCH");
  });
  it("읽기 상한(1000행)에 닿은 묶음만 방별 정확한 건수로", () => {
    expect(src).toContain("if (msgRows.length >= LEGACY_COUNT_ROW_CAP)");
  });
});

describe("B2 거래 탭 — 건수만, 긴 목록 나누기", () => {
  it("거래 채팅방 목록은 countOnly 로 건수만 받는다", () => {
    expect(read("components/admin/chats/AdminMessengerDomainRoomList.tsx")).toContain("/api/admin/chats/trade-legacy?countOnly=1");
    expect(read("app/api/admin/chats/trade-legacy/route.ts")).toContain('searchParams.get("countOnly") === "1"');
  });
  it("상품 id 는 100개씩 나눠 조회", () => {
    const src = read("lib/admin-chats/legacy-only-trade-chats.ts");
    expect(src).toContain("const LINKED_IN_CHUNK = 100;");
    expect(src).not.toMatch(/\.in\("post_id", items\)/);
  });
});

describe("B3 방 상세", () => {
  const route = read("app/api/admin/community-messenger/rooms/[id]/route.ts");
  const svc = read("lib/admin-community-messenger/service.ts");
  it("라우트가 방 행을 다시 읽지 않고 권한 확인의 방 종류를 쓴다, 신고 수·연결 주문은 상세와 동시에", () => {
    expect(route).not.toContain('.from("community_messenger_rooms")');
    expect(route).toContain("const domain = admin.domain;");
    expect(route).toMatch(/await Promise\.all\(\[\s*getAdminCommunityMessengerRoomDetail\(roomId\),/);
  });
  it("강제 종료 감사는 이 방 통화 id 로 직접 (플랫폼 전체 80건 읽고 거르지 않음), 진행 중 통화 조회는 유지", () => {
    expect(svc).toContain('.in("target_id", sessionIds)');
    expect(svc).toMatch(/\.in\("status", \["ringing", "active"\]\)/);
  });
  it("역링크·프로필·도메인 문맥·조치 기록을 동시에", () => {
    expect(svc).toContain("const domainRefPromise = resolveAdminCmRoomDomainRef(room);");
    expect(svc).toContain("const [profileMap, lang, ctx, actionAudits] = await Promise.all([");
  });
});

describe("B4·B5·B11 실시간·늦은 응답", () => {
  const page = read("components/admin/community-messenger/AdminCommunityMessengerDetailPage.tsx");
  it("방 상세: 이벤트 오지 않는 구독(audit_logs·reports) 제거, 2초에 1번으로 묶기", () => {
    expect(page).not.toContain('table: "audit_logs"');
    expect(page).not.toContain('table: "community_messenger_reports"');
    // 재감사 v2 §5-4: 2초 묶기 = 공통 훅(숨김 중 건너뛰고 보일 때 1번) — 동작 시험은 admin-hidden-aware-refresh.test.tsx
    expect(page).toMatch(/useHiddenAwareRefreshTrigger\([\s\S]{0,200}\s2000\s*\);/);
  });
  it("방 상세: 마지막 요청 번호만 반영", () => {
    expect(page).toContain("if (seq !== refreshSeqRef.current) return;");
    // 재감사: 화면 여는 요청 중에는 조용한 새로 고침을 건너뛰어 로딩이 멈추지 않는다
    expect(page).toContain("if (silent && loadingInFlightRef.current) return;");
  });
  it("통화 진행 중 탭: 3초에 1번, 화면 숨김 시 생략", () => {
    const calls = read("components/admin/chats/AdminChatCallsPage.tsx");
    expect(calls).toContain("const REALTIME_THROTTLE_MS = 3000;");
    expect(calls).toContain('document.visibilityState === "hidden"');
    expect(calls).toContain('document.addEventListener("visibilitychange", onVisible);');
  });
});

describe("B6·B7 대시보드·신고 처리", () => {
  it("대시보드: 지표·최근 활동 동시, 신고 카드·상태 표 동시, 유형별 신고 수는 건수만", () => {
    const d = read("lib/admin/domain-dashboard/load-messenger-domain-dashboard.ts");
    expect(d).toContain("const recentPagePromise = listAdminChatRoomsPaged(");
    expect(d).toContain("const [reportAction, stateMatrix] = await Promise.all([");
    expect(d).toContain("{ totalOnly: true }");
    expect(read("lib/admin-chat-reports/list-chat-report-queue.ts")).toContain("if (opts?.totalOnly) {");
  });
  it("신고 처리: 인증 1회 (행 가드가 방 가드에서 다시 인증하지 않음), 제한 권한은 같은 관리자 정보로", () => {
    const g = read("lib/admin/chat-admin/chat-admin-guards.ts");
    expect(g).toContain("return chatRoomAdminFromBase(base, roomId);");
    expect(read("app/api/admin/chat/report-queue/action/route.ts")).toContain("!actorHasChatAdmin(admin.actor)");
  });
});
