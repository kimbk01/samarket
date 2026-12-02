/**
 * telRING 어드민 운영 화면 결함 2건 (2026-12-02 실기 보고 · Owner 「화면 결함 2건 수정 진행」) — 구조 확인.
 * 1) 배달 주문 방인데 연결된 주문이 없으면 일반 방처럼 보였다 → 상세·목록에 「연결된 주문 없음」.
 * 2) 1:1 방의 삭제 불가 안내가 거래·배달 문구였다 → 방 종류별 안내 (`adminRoomNoDeleteReason`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "@/lib/i18n/admin-catalog";
import { translate } from "@/lib/i18n/messages";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const DETAIL = read("components/admin/community-messenger/AdminCommunityMessengerDetailPage.tsx");
const LIST = read("components/admin/chats/AdminMessengerDomainRoomList.tsx");

describe("배달 주문 방 — 연결된 주문 없음", () => {
  it("상세: 주문 정보가 없는 store_order 방은 일반 방 카드 전에 「연결된 주문 없음」 카드", () => {
    const missing = DETAIL.indexOf('if (info?.kind === "store_order_missing") {');
    const general = DETAIL.indexOf("// 일반 1:1 · 그룹");
    const linked = DETAIL.indexOf('if (info?.kind === "store_order") {');
    expect(linked).toBeGreaterThan(0);
    expect(missing).toBeGreaterThan(linked);
    expect(general).toBeGreaterThan(missing);
    expect(DETAIL.slice(missing, general)).toContain('t("admin_telring_order_not_linked")');
  });
  it("목록: store_order 방에 연결 주문이 없으면 「—」 대신 「연결된 주문 없음」", () => {
    expect(LIST).toMatch(/room\.linked\?\.kind === "store_order_missing" \? \(\s*<span className="text-sam-warning" data-admin-chat-room-order-missing>/);
    expect(LIST).toContain('t("admin_telring_order_not_linked")');
  });
});

describe("서버 — 「없음」은 조회 성공 + 0건일 때만 (오류면 단정 안 함)", () => {
  const SVC = read("lib/admin-community-messenger/service.ts");
  const LST = read("lib/admin-community-messenger/list-admin-rooms-paged.ts");
  it("상세: 조회 오류면 store_order_missing 을 넣지 않고, 방 연결로 못 찾으면 키 id 로 다시 찾는다 (목록과 같은 순서)", () => {
    expect(SVC).toContain("let orderLookupFailed = Boolean((orderRes as { error?: unknown }).error);");
    expect(SVC).toMatch(/!order\?\.id && !orderLookupFailed\) \{\s*domainInfo = \{ kind: "store_order_missing" \};/);
    expect(SVC).toMatch(/if \(byKey\.error\) orderLookupFailed = true;/);
  });
  it("목록: 주문 조회 오류면 store_order_missing 을 넣지 않는다", () => {
    expect(LST).toContain("let orderLookupFailed = Boolean((ordersByFk as { error?: unknown }).error);");
    expect(LST).toContain("if (more.error) orderLookupFailed = true;");
    expect(LST).toMatch(/\} else if \(!orderLookupFailed\) \{\s*out\.set\(roomId, \{ kind: "store_order_missing" \}\);/);
  });
});

describe("삭제 불가 안내 — 방 종류별", () => {
  it("상세는 방 종류별 키로 안내 (고정 거래·배달 문구 아님)", () => {
    expect(DETAIL).toContain("NO_DELETE_HINT_KEY[adminRoomNoDeleteReason(");
    expect(DETAIL).not.toContain(': t("admin_telring_room_actions_no_delete_hint")}');
  });
  it("문구: 1:1 안내에 거래·배달 말이 없다 (ko·en)", () => {
    const ko = translate("ko", "admin_telring_room_actions_no_delete_hint_direct");
    const en = translate("en", "admin_telring_room_actions_no_delete_hint_direct");
    expect(ko).toContain("1:1");
    expect(ko).not.toMatch(/거래|배달/);
    expect(en).not.toMatch(/trade|delivery/i);
    expect(translate("ko", "admin_telring_order_not_linked")).toBe("연결된 주문 없음");
  });
});
