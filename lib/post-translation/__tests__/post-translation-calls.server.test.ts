import { describe, expect, it, vi } from "vitest";

/** 하루 한도 = 운영 DB 호출 기록(지난 24시간 행 수) — Redis 없는 운영에서도 서버 전체 한 곳에서 센다 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/neighborhood/queries", () => ({
  getNeighborhoodPostDetail: async () => null,
}));
vi.mock("@/lib/posts/load-post-detail-shared", () => ({
  loadPostDetailShared: async () => null,
}));
vi.mock("@/lib/post-translation/translate-segments.server", () => ({
  PostTranslationModelError: class extends Error {},
  translatePostSegments: async () => ({
    translations: [],
    inputTokens: 0,
    outputTokens: 0,
  }),
}));

import {
  finishTranslationCall,
  reserveTranslationCall,
} from "@/lib/post-translation/post-translation-service.server";

type Counts = {
  mine: number | null;
  all: number | null;
  error?: boolean;
  insertFails?: boolean;
};

function fakeSb(c: Counts) {
  const log: Array<{ op: string; arg?: unknown }> = [];
  const sb = {
    from(table: string) {
      expect(table).toBe("post_translation_calls");
      return {
        select(_cols: string, opts?: { head?: boolean }) {
          if (opts?.head) {
            const filters: string[] = [];
            const q = {
              eq(col: string) {
                filters.push(col);
                return q;
              },
              gte(col: string, since: string) {
                expect(col).toBe("created_at");
                expect(Date.now() - Date.parse(since)).toBeGreaterThan(
                  23 * 3600_000
                );
                const isMine = filters.includes("user_id");
                return Promise.resolve({
                  count: isMine ? c.mine : c.all,
                  error: c.error ? { code: "42P01" } : null,
                });
              },
            };
            return q;
          }
          throw new Error("unexpected select");
        },
        insert(row: unknown) {
          log.push({ op: "insert", arg: row });
          return {
            select: () => ({
              single: async () =>
                c.insertFails
                  ? { data: null, error: { code: "x" } }
                  : { data: { id: "call-1" }, error: null },
            }),
          };
        },
        update(row: unknown) {
          log.push({ op: "update", arg: row });
          return { eq: async () => ({ error: null }) };
        },
      };
    },
  };
  return { sb: sb as never, log };
}

const input = {
  userId: "u1",
  domain: "trade" as const,
  postId: "p1",
  target: "ko" as const,
};

describe("reserveTranslationCall", () => {
  it("한도 안이면 기록 1행을 넣고 id 를 돌려준다", async () => {
    const { sb, log } = fakeSb({ mine: 3, all: 100 });
    expect(await reserveTranslationCall(sb, input)).toEqual({
      ok: true,
      callId: "call-1",
    });
    expect(log[0]).toMatchObject({
      op: "insert",
      arg: { user_id: "u1", status: "reserved", model: "claude-haiku-5-5" },
    });
  });

  it("회원 30번·전체 2,000번이면 daily_limit (기록 안 넣음)", async () => {
    for (const c of [
      { mine: 30, all: 100 },
      { mine: 0, all: 2000 },
    ]) {
      const { sb, log } = fakeSb(c);
      expect(await reserveTranslationCall(sb, input)).toEqual({
        ok: false,
        code: "daily_limit",
      });
      expect(log).toEqual([]);
    }
  });

  it("셀 수 없거나(표 없음) 넣지 못하면 translation_unavailable — 번역 서비스를 부르지 않게", async () => {
    expect(
      await reserveTranslationCall(
        fakeSb({ mine: null, all: null, error: true }).sb,
        input
      )
    ).toEqual({
      ok: false,
      code: "translation_unavailable",
    });
    expect(
      await reserveTranslationCall(
        fakeSb({ mine: 0, all: 0, insertFails: true }).sb,
        input
      )
    ).toEqual({
      ok: false,
      code: "translation_unavailable",
    });
  });
});

describe("finishTranslationCall", () => {
  it("결과·토큰 수를 기록한다", async () => {
    const { sb, log } = fakeSb({ mine: 0, all: 0 });
    await finishTranslationCall(sb, "call-1", {
      status: "ok",
      inputTokens: 1200,
      outputTokens: 900,
    });
    expect(log[0]).toMatchObject({
      op: "update",
      arg: { status: "ok", input_tokens: 1200, output_tokens: 900 },
    });
  });
});
