/**
 * 라운지 처음 진입 회색 뼈대 (설계 docs/audit/resume-network-recovery-audit-2026-12-03.md §10 E2 · Owner 「네, 구현해」).
 * E1(시작 미리받기 FULL)은 재감사에서 효과 없음 확인 — 하단 탭 링크가 이미 FULL 미리받기(Next link.js) → 제외.
 * 실기 12-03 19:27: 「피드 줄 뼈대 약 1.8초 → 격자 빈 카드 → 사진」.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";

describe("E2 — 뼈대를 목적지 모양으로", () => {
  it("라운지 허브라도 목적지가 /market 이면 마켓 격자 틀(피드 줄 아님)", () => {
    const html = renderToStaticMarkup(<BottomNavHubSkeleton hub="community" targetPath="/market" />);
    expect(html).toContain('data-bottom-nav-hub-skeleton-market="1"');
    expect(html).toContain("grid-cols-2");
    expect((html.match(/<li/g) ?? []).length).toBe(12);
    expect((html.match(/<li>/g) ?? []).length).toBe(6);
  });
  it("쿼리가 붙은 /market 도 마켓 틀 · /philife·/moim·목적지 모름은 예전 피드 뼈대", () => {
    expect(renderToStaticMarkup(<BottomNavHubSkeleton hub="community" targetPath="/market?location=all" />)).toContain(
      'data-bottom-nav-hub-skeleton-market="1"'
    );
    for (const p of ["/philife", "/moim", null]) {
      expect(renderToStaticMarkup(<BottomNavHubSkeleton hub="community" targetPath={p} />)).not.toContain(
        "data-bottom-nav-hub-skeleton-market"
      );
    }
  });
  it("다른 허브(홈·디픽·내정보)는 그대로", () => {
    expect(renderToStaticMarkup(<BottomNavHubSkeleton hub="home" targetPath="/home" />)).not.toContain(
      "data-bottom-nav-hub-skeleton-market"
    );
  });
  it("구조 확인 — 허브 보관대가 목적지 경로를 넘긴다", () => {
    const src = readFileSync("components/layout/HubRetentionStack.tsx", "utf8");
    expect(src).toContain("<BottomNavHubSkeleton hub={showingHub} targetPath={showingTarget?.href ?? null} />");
  });
});
