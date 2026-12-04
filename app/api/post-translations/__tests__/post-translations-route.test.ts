import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** 게시물 「번역 보기」 라우트 순서 — 로그인 → 입력 → 1분 한도 → 설정 → 글(보기 자격) → 언어 → 저장본 → 하루 한도 → 번역 */
const state = vi.hoisted(() => ({
  userId: "11111111-1111-4111-8111-111111111111" as string | null,
  configured: true,
  limits: {} as Record<string, boolean>,
  loaded: null as null | {
    source: { title: string; content: string; contentBlocks: null };
    sourceLang: string | null;
  },
  stored: { ok: true, payload: null } as
    | { ok: true; payload: unknown }
    | { ok: false; code: string },
  fresh: null as unknown,
  hasSegments: true,
  reserve: { ok: true, callId: "c1" } as
    | { ok: true; callId: string }
    | { ok: false; code: string },
  calls: [] as string[],
  finished: [] as Array<{ status: string; inputTokens: number; outputTokens: number }>,
  translateThrows: false,
}));

vi.mock("@/lib/auth/api-session", () => ({
  getOptionalAuthenticatedUserId: async () => state.userId,
}));
vi.mock("@/lib/http/api-route", () => ({
  enforceRateLimit: async ({ key }: { key: string }) => {
    state.calls.push(`limit:${key.split(":").slice(0, 2).join(":")}`);
    return { ok: state.limits[key] !== false };
  },
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => ({}),
}));
vi.mock("@/lib/supabase/resolve-posts-read-clients", () => ({
  resolvePostsReadClients: () => ({}),
}));
vi.mock("@/lib/post-translation/translate-segments.server", () => ({
  isPostTranslationConfigured: () => state.configured,
}));
vi.mock("@/lib/post-translation/post-translation-service.server", () => ({
  loadPostForTranslation: async () => {
    state.calls.push("load");
    return state.loaded;
  },
  reserveTranslationCall: async () => {
    state.calls.push("reserve");
    return state.reserve;
  },
  finishTranslationCall: async (
    _sb: unknown,
    _id: string,
    r: { status: string; inputTokens: number; outputTokens: number }
  ) => {
    state.calls.push(`finish:${r.status}`);
    state.finished.push(r);
  },
  planTranslationFor: () => {
    state.calls.push("plan");
    return state.hasSegments ? { segments: ["x"], build: () => null } : null;
  },
  postTranslationSourceHash: () => "h".repeat(64),
  readStoredPostTranslation: async () => {
    state.calls.push("stored");
    return state.stored;
  },
  translateAndStorePost: async () => {
    state.calls.push("translate");
    if (state.translateThrows) throw new Error("boom");
    return state.fresh;
  },
}));

import { POST } from "@/app/api/post-translations/route";

const POST_ID = "22222222-2222-4222-8222-222222222222";
const payload = { title: "제목", content: "본문", contentBlocks: null };

function call(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/post-translations", {
      method: "POST",
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  state.userId = "11111111-1111-4111-8111-111111111111";
  state.configured = true;
  state.limits = {};
  state.loaded = {
    source: { title: "Bike", content: "Good condition", contentBlocks: null },
    sourceLang: "en",
  };
  state.stored = { ok: true, payload: null };
  state.fresh = {
    ok: true,
    payload,
    fallbackCount: 0,
    inputTokens: 100,
    outputTokens: 50,
  };
  state.calls = [];
  state.finished = [];
  state.translateThrows = false;
  state.hasSegments = true;
  state.reserve = { ok: true, callId: "c1" };
});

describe("POST /api/post-translations", () => {
  it("비로그인 → 401 (글을 읽지 않는다)", async () => {
    state.userId = null;
    const res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(401);
    expect(state.calls).toEqual([]);
  });

  it("잘못된 입력 → 400", async () => {
    for (const body of [
      { domain: "store", postId: POST_ID, targetLang: "ko" },
      { domain: "trade", postId: "not-a-uuid", targetLang: "ko" },
      { domain: "trade", postId: POST_ID, targetLang: "ja" },
    ]) {
      expect((await call(body)).status).toBe(400);
    }
  });

  it("번역 키 미등록·표 없음 → 503 (번역 서비스 호출 없음)", async () => {
    state.configured = false;
    const res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(503);
    // 영구 원인(키 없음)은 별도 코드 — 앱이 이 코드에서만 버튼을 거둔다
    expect((await res.json()).code).toBe("translation_not_configured");
    expect(state.calls).not.toContain("translate");

    state.configured = true;
    state.stored = { ok: false, code: "translation_unavailable" };
    expect(
      (await call({ domain: "trade", postId: POST_ID, targetLang: "ko" }))
        .status
    ).toBe(503);
    expect(state.calls).not.toContain("translate");
  });

  it("못 보는 글 → 404", async () => {
    state.loaded = null;
    expect(
      (await call({ domain: "community", postId: POST_ID, targetLang: "ko" }))
        .status
    ).toBe(404);
  });

  it("원래 언어 = 목표 언어 → 409 same_language, 글자 없음 → 409 nothing_to_translate", async () => {
    let res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "en",
    });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("same_language");

    state.loaded = {
      source: { title: "", content: "🔥", contentBlocks: null },
      sourceLang: null,
    };
    res = await call({ domain: "trade", postId: POST_ID, targetLang: "ko" });
    expect((await res.json()).code).toBe("nothing_to_translate");
    expect(state.calls).not.toContain("translate");
  });

  it("같은 원문 저장본이 있으면 바로 돌려주고 하루 한도·번역을 쓰지 않는다", async () => {
    state.stored = { ok: true, payload };
    const res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      sourceLang: "en",
      targetLang: "ko",
      translation: payload,
    });
    expect(state.calls).toEqual([
      "limit:post-translate:minute",
      "load",
      "stored",
    ]);
  });

  it("저장본이 없으면 하루 한도·호출 기록(운영 DB) 뒤 번역, 끝나면 기록 마감", async () => {
    const res = await call({
      domain: "community",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(state.calls).toEqual([
      "limit:post-translate:minute",
      "load",
      "stored",
      "plan",
      "reserve",
      "translate",
      "finish:ok",
    ]);
  });

  it("보낼 조각이 없으면 409 nothing_to_translate — 하루 한도를 쓰지 않는다", async () => {
    state.hasSegments = false;
    const res = await call({
      domain: "community",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("nothing_to_translate");
    expect(state.calls).not.toContain("reserve");
    expect(state.calls).not.toContain("translate");
  });

  it("하루 한도를 넘으면 429 daily_limit (번역 없음)", async () => {
    state.reserve = { ok: false, code: "daily_limit" };
    const res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("daily_limit");
    expect(state.calls).not.toContain("translate");
  });

  it("호출 기록 표가 없거나 셀 수 없으면 503 (번역 서비스 부르지 않음)", async () => {
    state.reserve = { ok: false, code: "translation_unavailable" };
    const res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect(res.status).toBe(503);
    expect(state.calls).not.toContain("translate");
  });

  it("1분 한도를 넘으면 429 rate_limited (글을 읽지 않는다)", async () => {
    state.limits[`post-translate:minute:${state.userId}`] = false;
    const res = await call({
      domain: "trade",
      postId: POST_ID,
      targetLang: "ko",
    });
    expect((await res.json()).code).toBe("rate_limited");
    expect(state.calls).not.toContain("load");
  });

  it("번역 실패 → 502, 호출 기록은 failed 로 마감하고 실패 전에 쓴 토큰도 남긴다", async () => {
    state.fresh = {
      ok: false,
      code: "translation_failed",
      inputTokens: 40,
      outputTokens: 12,
    };
    expect(
      (await call({ domain: "trade", postId: POST_ID, targetLang: "ko" }))
        .status
    ).toBe(502);
    expect(state.finished).toEqual([
      { status: "failed", inputTokens: 40, outputTokens: 12 },
    ]);
  });

  it("번역 중 예외가 나도 호출 기록은 failed 로 마감한다", async () => {
    state.translateThrows = true;
    await expect(
      call({ domain: "trade", postId: POST_ID, targetLang: "ko" })
    ).rejects.toThrow("boom");
    expect(state.finished).toEqual([
      { status: "failed", inputTokens: 0, outputTokens: 0 },
    ]);
  });
});
