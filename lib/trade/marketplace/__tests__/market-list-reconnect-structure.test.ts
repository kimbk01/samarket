/**
 * 구조 확인(코드 문자열) — 라운지 마켓 목록 실패 화면 회복 (설계 docs/audit/resume-network-recovery-audit-2026-12-03.md §5-2 D3).
 * 동작 확인은 실기(비행기 모드 → 복귀 → 손대지 않고 목록 표시)로 한다. 이 시험은 화면 컴포넌트를 그리지 않는다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("components/home/HomeProductList.tsx", "utf8");
const silent = src.slice(src.indexOf("const refreshSilent = useCallback"), src.indexOf("useLayoutEffect(() => {\n    refreshSilentRef.current = refreshSilent;"));

describe("구조 확인 — HomeProductList", () => {
  it("조용한 갱신: 실패면 목록·시각을 건드리지 않음(30초 차단 없음)", () => {
    const failedAt = silent.indexOf("if (res.failed) return;");
    expect(failedAt).toBeGreaterThan(0);
    expect(failedAt).toBeLessThan(silent.indexOf("lastLoadedAtRef.current = Date.now();"));
  });
  it("조용한 갱신 성공이 오류 상태를 푼다", () => {
    expect(silent).toMatch(/setListState\(\(s\) => \(s === "error"/);
  });
  it("오류 화면일 때만 등록 — 목록 오류는 연결 복귀만, 동네 확인 실패는 동네 확인 다시 시도(복귀·연결 복귀)", () => {
    expect(src).toMatch(/useRetryOnReconnect\(\s*showLocationHydrateError \? "trade-market-location" : "trade-market-list",\s*showError,\s*showLocationHydrateError \? retryLocationHydrate : retryListAwaitable,\s*showLocationHydrateError \? RETRY_ON_RESUME_AND_RECONNECT : RETRY_ON_RECONNECT_ONLY\s*\)/);
    expect(src).toContain('const RETRY_ON_RECONNECT_ONLY: readonly AppResumeTrigger[] = ["reconnect"];');
  });
});
