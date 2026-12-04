import { beforeEach, describe, expect, it, vi } from "vitest";

/** Claude Haiku 5.5 호출부 — 요청 모양·개수 검사·잘림 시 나눠 보내기·거절 */
const sdk = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: sdk.create };
  },
}));

function reply(translations: unknown, stop_reason = "end_turn") {
  return {
    stop_reason,
    usage: { input_tokens: 10, output_tokens: 5 },
    content: [{ type: "text", text: JSON.stringify({ translations }) }],
  };
}

async function load() {
  vi.resetModules();
  return import("@/lib/post-translation/translate-segments.server");
}

beforeEach(() => {
  sdk.create.mockReset();
  process.env.ANTHROPIC_API_KEY = "test-key-for-unit-test";
});

describe("translatePostSegments", () => {
  it("키가 없으면 not_configured (호출 없음)", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const m = await load();
    expect(m.isPostTranslationConfigured()).toBe(false);
    await expect(m.translatePostSegments(["a"], "ko")).rejects.toMatchObject({
      reason: "not_configured",
    });
    expect(sdk.create).not.toHaveBeenCalled();
  });

  it("모델·낮은 노력·JSON 구조 출력으로 보내고 순서대로 받는다", async () => {
    sdk.create.mockResolvedValueOnce(reply(["가", "나"]));
    const m = await load();
    const r = await m.translatePostSegments(["a", "b"], "ko");
    expect(r).toEqual({
      translations: ["가", "나"],
      inputTokens: 10,
      outputTokens: 5,
    });
    const req = sdk.create.mock.calls[0]![0];
    expect(req.model).toBe("claude-haiku-5-5");
    expect(req.output_config.effort).toBe("low");
    expect(req.output_config.format.type).toBe("json_schema");
    expect(req).not.toHaveProperty("temperature");
    // 호출당 시간 상한(라우트 60초 안) — SDK 자동 재시도 없음
    expect(sdk.create.mock.calls[0]![1].timeout).toBeLessThanOrEqual(25_000);
    expect(JSON.parse(req.messages[0].content)).toEqual({
      target_language: "Korean",
      segments: ["a", "b"],
    });
  });

  it("개수가 틀리면 1번 다시 보내고, 또 틀리면 invalid_output", async () => {
    sdk.create
      .mockResolvedValueOnce(reply(["only one"]))
      .mockResolvedValueOnce(reply(["x", "y"]));
    const m = await load();
    expect(
      (await m.translatePostSegments(["a", "b"], "en")).translations
    ).toEqual(["x", "y"]);

    sdk.create.mockReset();
    sdk.create.mockResolvedValue(reply(["only one"]));
    await expect(
      m.translatePostSegments(["a", "b"], "en")
    ).rejects.toMatchObject({ reason: "invalid_output" });
    expect(sdk.create).toHaveBeenCalledTimes(2);
  });

  it("응답이 잘리면(max_tokens) 반으로 나눠 다시 보낸다", async () => {
    sdk.create
      .mockResolvedValueOnce(reply([], "max_tokens"))
      .mockResolvedValueOnce(reply(["A"]))
      .mockResolvedValueOnce(reply(["B"]));
    const m = await load();
    const r = await m.translatePostSegments(["a", "b"], "en");
    expect(r.translations).toEqual(["A", "B"]);
    expect(r.inputTokens).toBe(30);
  });

  it("거절(refusal) → refusal 오류", async () => {
    sdk.create.mockResolvedValueOnce(reply([], "refusal"));
    const m = await load();
    await expect(m.translatePostSegments(["a"], "en")).rejects.toMatchObject({
      reason: "refusal",
    });
  });

  it("서비스 오류는 1번 다시, 두 번 실패하면 api_error", async () => {
    sdk.create
      .mockRejectedValueOnce(new Error("overloaded"))
      .mockResolvedValueOnce(reply(["ok"]));
    const m = await load();
    expect((await m.translatePostSegments(["a"], "en")).translations).toEqual([
      "ok",
    ]);
    sdk.create.mockReset();
    sdk.create.mockRejectedValue(new Error("overloaded"));
    await expect(m.translatePostSegments(["a"], "en")).rejects.toMatchObject({
      reason: "api_error",
    });
  });

  it("실패해도 이미 쓴 토큰(첫 시도·다시 보낸 것)을 오류에 싣는다", async () => {
    sdk.create.mockResolvedValue(reply(["only one"]));
    const m = await load();
    const err = await m
      .translatePostSegments(["a", "b"], "en")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      reason: "invalid_output",
      usage: { inputTokens: 20, outputTokens: 10 },
    });
  });

  it("나눠 보낸 반쪽이 실패해도 앞 호출·다른 반쪽 토큰을 센다", async () => {
    sdk.create
      .mockResolvedValueOnce(reply([], "max_tokens"))
      .mockResolvedValueOnce(reply(["A"]))
      .mockResolvedValueOnce(reply([], "refusal"));
    const m = await load();
    const err = await m
      .translatePostSegments(["a", "b"], "en")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      reason: "refusal",
      usage: { inputTokens: 30, outputTokens: 15 },
    });
  });
});
