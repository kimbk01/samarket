/**
 * D9 (디픽 재감사 2026-12-06) — 보완 제출 화면 서약 칸은 서버(`resubmit/route.ts`)와 같은 판정:
 * 업종을 바꾼 실매장만. 샘플·시험 매장은 업종을 바꿔도 서약을 요구하지 않는다(서버도 건너뜀).
 */
import { describe, expect, it } from "vitest";
import { resolveBusinessApplyNeedsPledge } from "@/lib/business/business-apply-submit-gate";

describe("D9 서약 칸 필요 여부", () => {
  it("새 신청은 항상 서약", () => {
    expect(resolveBusinessApplyNeedsPledge({ mode: "apply", taxonomyChanged: false, storeKind: null })).toBe(true);
  });
  it("보완 제출 · 업종 변경 · 샘플 매장 → 서약 없음", () => {
    expect(resolveBusinessApplyNeedsPledge({ mode: "revise", taxonomyChanged: true, storeKind: "sample" })).toBe(false);
  });
  it("보완 제출 · 업종 변경 · 실매장(또는 값 없음) → 서약", () => {
    expect(resolveBusinessApplyNeedsPledge({ mode: "revise", taxonomyChanged: true, storeKind: "real" })).toBe(true);
    expect(resolveBusinessApplyNeedsPledge({ mode: "revise", taxonomyChanged: true, storeKind: undefined })).toBe(true);
    expect(resolveBusinessApplyNeedsPledge({ mode: "revise", taxonomyChanged: true, storeKind: " " })).toBe(true);
  });
  it("보완 제출 · 업종 그대로 → 서약 없음", () => {
    expect(resolveBusinessApplyNeedsPledge({ mode: "revise", taxonomyChanged: false, storeKind: "real" })).toBe(false);
  });
});
