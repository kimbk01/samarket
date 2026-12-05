import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { shouldShowAddressListRefreshNotice } from "@/lib/addresses/address-list-refresh-notice";

describe("주소 목록 다시 받기 실패 안내 (최종 감사 2026-12-06 재감사 — 서버 실패가 조용히 묻히지 않게)", () => {
  it("목록이 보이고 연결 정상인데 실패(서버 500) → 안내를 보인다", () => {
    expect(shouldShowAddressListRefreshNotice({ listLength: 2, refreshFailed: true, networkProblem: null })).toBe(true);
  });
  it("연결 문제면 하단 띠가 알리므로 목록 위 상자 없음", () => {
    expect(shouldShowAddressListRefreshNotice({ listLength: 2, refreshFailed: true, networkProblem: "device_offline" })).toBe(false);
  });
  it("목록이 없으면 공통 실패 화면이 맡는다 · 실패가 아니면 없음", () => {
    expect(shouldShowAddressListRefreshNotice({ listLength: 0, refreshFailed: true, networkProblem: null })).toBe(false);
    expect(shouldShowAddressListRefreshNotice({ listLength: 2, refreshFailed: false, networkProblem: null })).toBe(false);
  });
  it("구조 확인: 화면이 이 판정을 쓰고, 연결이 돌아오면 1번 스스로 다시 받는다", () => {
    const src = readFileSync(`${process.cwd()}/components/addresses/AddressManagementClient.tsx`, "utf8");
    expect(src).toContain("shouldShowAddressListRefreshNotice({ listLength: list.length, refreshFailed: listRefreshFailed, networkProblem })");
    expect(src).toContain('useRetryOnReconnect("address-list-refresh", listRefreshFailed, retryListRefresh, LOAD_FAILURE_RECONNECT_ONLY);');
    expect(src).toContain('t("addr_ui_list_refresh_failed")');
  });
});
