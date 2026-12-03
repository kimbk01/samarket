/**
 * PR B — 메신저 대화 목록·거래 채팅 목록 실패 회복 (설계 docs/audit/resume-network-recovery-audit-2026-12-03.md §5-2 D6).
 * 판정 함수는 동작 시험, 화면 연결은 구조 확인(코드 문자열 — 화면을 그리지 않음). 동작 확인은 실기(비행기 모드 → 복귀).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({ registerAppResumeTask: () => () => {} }));
import { isRetryableTradeListFailure } from "@/components/community-messenger/domain-shell-canary/DomainTradeListCanaryGate";

describe("거래 채팅 목록 — 자동 다시 읽기 대상 판정", () => {
  it("네트워크(던짐)·사용자 확인 불가·서버 5xx 만", () => {
    expect(isRetryableTradeListFailure("runtime_exception")).toBe(true);
    expect(isRetryableTradeListFailure("auth_unavailable")).toBe(true);
    expect(isRetryableTradeListFailure("http_503")).toBe(true);
    expect(isRetryableTradeListFailure("http_404")).toBe(false);
    expect(isRetryableTradeListFailure("not_allowlisted")).toBe(false);
    expect(isRetryableTradeListFailure("viewer_mismatch")).toBe(false);
    expect(isRetryableTradeListFailure("bundle_killed")).toBe(false);
    expect(isRetryableTradeListFailure(null)).toBe(false);
  });
});

describe("구조 확인 — 거래 채팅 목록", () => {
  const src = readFileSync("components/community-messenger/domain-shell-canary/DomainTradeListCanaryGate.tsx", "utf8");
  it("다시 시도는 문서 새로고침이 아니라 제자리 다시 읽기", () => {
    expect(src).not.toMatch(/^\s*window\.location\.reload\(\);/m);
    expect(src).toContain("onClick={retryTradeList}");
    expect(src).toContain("}, [softFail, loadAttempt]);");
  });
  it("오프라인 사용자 확인 실패는 「허용 목록 아님」과 구분", () => {
    expect(src).toContain("if (!uid && authError && isAuthRetryableFetchError(authError)) {");
  });
  it("끝난 실행의 실패는 새 성공 화면을 덮지 않는다 — 실행 안 실패는 모두 failIfCurrent", () => {
    const effect = src.slice(src.indexOf("const failIfCurrent"), src.indexOf("}, [softFail, loadAttempt]);"));
    expect(effect).toContain("if (!cancelled) softFail(trigger, extra);");
    expect(effect.match(/softFail\(/g)?.length).toBe(1);
  });
  it("오류이고 다시 읽을 만한 실패일 때만 연결 복귀 등록", () => {
    expect(src).toMatch(/useRetryOnReconnect\(\s*"trade-chat-list",\s*mode === "error" && isRetryableTradeListFailure\(reason\),\s*retryTradeList\s*\)/);
  });
});

describe("구조 확인 — 메신저 대화 목록", () => {
  const src = readFileSync("lib/community-messenger/home/use-community-messenger-home-bootstrap.ts", "utf8");
  it("첫 읽기 실패로 비었을 때만(로그인 필요 제외) 전체 다시 읽기 등록", () => {
    expect(src).toContain('useRetryOnReconnect("messenger-home", pageError != null && data == null && !authRequired, refreshAfterFirstLoadFailure);');
    expect(src).toContain("const refreshAfterFirstLoadFailure = useCallback(() => refreshRef.current(false), []);");
  });
});
