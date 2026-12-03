/**
 * 정보 공유 포인트 정책 저장 본문 — 주제 정책 첫 저장이 전체 공통 정책 행을 덮어쓰던 결함 (2026-12-03).
 */
import { describe, expect, it } from "vitest";
import { buildBoardPointPolicySavePayload } from "@/lib/admin/community-admin/board-point-policy-save-payload";
import type { BoardPointPolicy } from "@/lib/types/point-policy";

const GLOBAL = {
  id: "bpp-global",
  boardKey: "community_global",
  boardName: "전체",
  updatedAt: "2026-12-01T00:00:00Z",
  policyVersion: 4,
  writeFixedPoint: 10,
} as unknown as BoardPointPolicy;

const GOLF = {
  id: "bpp-golf",
  boardKey: "golf",
  boardName: "골프",
  updatedAt: "2026-12-02T00:00:00Z",
  policyVersion: 2,
  writeFixedPoint: 5,
} as unknown as BoardPointPolicy;

describe("포인트 정책 저장 본문", () => {
  it("주제 정책이 없을 때(틀 = 전체 공통): id·버전 없이 새 정책 — 공통 정책 행을 건드리지 않음", () => {
    const { policy, expectedUpdatedAt } = buildBoardPointPolicySavePayload(
      { ...GLOBAL, boardKey: "golf", boardName: "골프", policyLayer: "topic", id: undefined, writeFixedPoint: 7 },
      GLOBAL
    );
    expect(policy.id).toBeUndefined();
    expect(expectedUpdatedAt).toBeNull();
    expect(policy.updatedAt).toBeUndefined();
    expect(policy.policyVersion).toBeUndefined();
    expect(policy.boardKey).toBe("golf");
    expect(policy.writeFixedPoint).toBe(7);
  });

  it("폼 값에 공통 정책 id 가 섞여 와도 다른 게시판이면 버린다", () => {
    const { policy } = buildBoardPointPolicySavePayload({ boardKey: "golf", id: "bpp-global" }, GLOBAL);
    expect(policy.id).toBeUndefined();
  });

  it("주제 정책이 있을 때: 그 행 id·버전으로 수정", () => {
    const { policy, expectedUpdatedAt } = buildBoardPointPolicySavePayload(
      { boardKey: "golf", id: "bpp-golf", writeFixedPoint: 8 },
      GOLF
    );
    expect(policy.id).toBe("bpp-golf");
    expect(expectedUpdatedAt).toBe("2026-12-02T00:00:00Z");
    expect(policy.policyVersion).toBe(2);
  });

  it("전체 공통 정책 저장: 공통 행 id·버전으로 수정 (기존 동작 유지)", () => {
    const { policy, expectedUpdatedAt } = buildBoardPointPolicySavePayload(
      { boardKey: "community_global", writeFixedPoint: 12 },
      GLOBAL
    );
    expect(policy.id).toBe("bpp-global");
    expect(expectedUpdatedAt).toBe("2026-12-01T00:00:00Z");
  });
});
