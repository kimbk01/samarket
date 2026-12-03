/**
 * 새 게시판 포인트 정책 만들기가 board_key UNIQUE 충돌(다른 관리자가 먼저 만듦)이면 409 `stale` 코드로 (2026-12-03 재감사 낮음).
 */
import { describe, expect, it } from "vitest";
import { BOARD_POINT_POLICY_STALE_CODE, saveBoardPointPolicyDb } from "@/lib/points/point-policy-db";

function sbReturning(error: { code: string; message: string }) {
  const chain = {
    upsert: () => chain,
    select: () => chain,
    single: async () => ({ data: null, error }),
  };
  return { from: () => chain } as never;
}

const input = { boardKey: "golf", boardName: "골프" } as never;

describe("새 정책 만들기 충돌", () => {
  it("UNIQUE 충돌(23505) + 새 정책 → stale 코드", async () => {
    await expect(saveBoardPointPolicyDb(sbReturning({ code: "23505", message: "dup" }), input)).rejects.toMatchObject({
      code: BOARD_POINT_POLICY_STALE_CODE,
    });
  });

  it("다른 오류는 그대로 실패", async () => {
    await expect(saveBoardPointPolicyDb(sbReturning({ code: "42501", message: "denied" }), input)).rejects.toThrow("denied");
  });

  it("기존 정책(id 있음) 저장의 23505 는 stale 로 바꾸지 않음", async () => {
    await expect(
      saveBoardPointPolicyDb(sbReturning({ code: "23505", message: "dup" }), { ...(input as object), id: "bpp-1" } as never)
    ).rejects.toThrow("dup");
  });
});
