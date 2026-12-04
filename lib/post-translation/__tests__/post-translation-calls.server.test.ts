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
  /** 자기 행 포함 순번(넣은 뒤 셈) */
  mine: number | null;
  all: number | null;
  error?: boolean;
  insertFails?: boolean;
};

const CREATED_AT = "2026-12-04T13:00:00.000Z";

function fakeSb(c: Counts) {
  const log: Array<{ op: string; arg?: unknown }> = [];
  const sb = {
    from(table: string) {
      expect(table).toBe("post_translation_calls");
      return {
        select(_cols: string, opts?: { head?: boolean }) {
          if (opts?.head) {
            log.push({ op: "count" });
            const filters: string[] = [];
            let since = "";
            const q = {
              eq(col: string) {
                filters.push(col);
                return q;
              },
              gt(col: string, v: string) {
                expect(col).toBe("created_at");
                since = v;
                return q;
              },
              lte(col: string, until: string) {
                expect(col).toBe("created_at");
                // 창 = 자기 행 시각까지 24시간 (뒤에 들어온 행은 세지 않는다)
                expect(until).toBe(CREATED_AT);
                expect(Date.parse(until) - Date.parse(since)).toBe(24 * 3600_000);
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
                  : { data: { id: "call-1", created_at: CREATED_AT }, error: null },
            }),
          };
        },
        update(row: unknown) {
          log.push({ op: "update", arg: row });
          return { eq: async () => ({ error: null }) };
        },
        delete() {
          return {
            eq: async (_col: string, id: string) => {
              log.push({ op: "delete", arg: id });
              return { error: null };
            },
          };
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
  it("먼저 1행을 넣고 그 뒤에 센다 — 30번째·2,000번째까지는 통과", async () => {
    const { sb, log } = fakeSb({ mine: 30, all: 2000 });
    expect(await reserveTranslationCall(sb, input)).toEqual({
      ok: true,
      callId: "call-1",
    });
    expect(log[0]).toMatchObject({
      op: "insert",
      arg: { user_id: "u1", status: "reserved", model: "claude-haiku-5-5" },
    });
    expect(log.slice(1).map((l) => l.op)).toEqual(["count", "count"]);
  });

  it("순번이 회원 31번째·전체 2,001번째면 자기 행을 지우고 daily_limit (동시에 눌러도 넘치지 않음)", async () => {
    for (const c of [
      { mine: 31, all: 100 },
      { mine: 1, all: 2001 },
    ]) {
      const { sb, log } = fakeSb(c);
      expect(await reserveTranslationCall(sb, input)).toEqual({
        ok: false,
        code: "daily_limit",
      });
      expect(log.at(-1)).toEqual({ op: "delete", arg: "call-1" });
    }
  });

  it("셀 수 없으면 자기 행을 지우고, 넣지 못하면 세지 않고 translation_unavailable", async () => {
    const counted = fakeSb({ mine: null, all: null, error: true });
    expect(await reserveTranslationCall(counted.sb, input)).toEqual({
      ok: false,
      code: "translation_unavailable",
    });
    expect(counted.log.at(-1)).toEqual({ op: "delete", arg: "call-1" });

    const noInsert = fakeSb({ mine: 0, all: 0, insertFails: true });
    expect(await reserveTranslationCall(noInsert.sb, input)).toEqual({
      ok: false,
      code: "translation_unavailable",
    });
    expect(noInsert.log.map((l) => l.op)).toEqual(["insert"]);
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
