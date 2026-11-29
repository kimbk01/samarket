import { describe, expect, it } from "vitest";
import { createAdminBellLatestResponseGate } from "@/lib/admin/admin-bell-latest-response";

describe("종 — 늦게 도착한 옛 응답 버리기", () => {
  it("먼저 시작한 주기 조회가 처리 직후 새로 읽기보다 늦게 오면 버린다", () => {
    const g = createAdminBellLatestResponseGate();
    const poll = g.begin(); // 옛 숫자를 읽는 중
    const fresh = g.begin(); // 처리 직후 새로 읽기
    expect(g.accept(fresh)).toBe(true);
    expect(g.accept(poll)).toBe(false);
  });

  it("순서대로 오면 모두 반영 · 같은 요청에 합류한 호출(같은 번호)도 반영", () => {
    const g = createAdminBellLatestResponseGate();
    const a = g.begin();
    expect(g.accept(a)).toBe(true);
    expect(g.accept(a)).toBe(true);
    const b = g.begin();
    expect(g.accept(b)).toBe(true);
  });

  it("예외로 끝난 요청: 그 사이 더 새 응답이 반영됐는지 알 수 있다 (오류 표시로 새 숫자를 덮지 않게)", () => {
    const g = createAdminBellLatestResponseGate();
    const atCall = g.appliedSeq(); // 느린 요청 시작
    g.begin();
    const fresh = g.begin();
    expect(g.accept(fresh)).toBe(true); // 그 사이 새로 읽기 반영
    expect(g.appliedSeq()).not.toBe(atCall); // → 느린 요청의 예외는 오류 표시하지 않음
  });
});
