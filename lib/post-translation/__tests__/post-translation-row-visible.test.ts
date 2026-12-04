import { describe, expect, it } from "vitest";
import { isPostTranslationRowVisible } from "@/lib/post-translation/use-post-translation.client";

/** 「번역 보기」 줄 — 번역 중·번역됨이면 「원문 보기」를 잃지 않게 항상, 서비스 미설정 뒤엔 다른 글에서 거둔다 */
const base = { offered: true, declined: false, serviceNotConfigured: false };

describe("isPostTranslationRowVisible", () => {
  it("번역 대상이면 보인다, 대상이 아니거나 거절했으면 숨는다", () => {
    expect(isPostTranslationRowVisible({ ...base, state: "idle" })).toBe(true);
    expect(isPostTranslationRowVisible({ ...base, offered: false, state: "idle" })).toBe(false);
    expect(isPostTranslationRowVisible({ ...base, declined: true, state: "idle" })).toBe(false);
  });

  it("번역된 글은 서비스 미설정을 안 뒤에도 「원문 보기」 줄을 남긴다", () => {
    expect(
      isPostTranslationRowVisible({ ...base, serviceNotConfigured: true, state: "translated" })
    ).toBe(true);
    expect(
      isPostTranslationRowVisible({ ...base, offered: false, state: "translated" })
    ).toBe(true);
  });

  it("서비스 미설정을 안 뒤에는 오류를 보여 주는 그 글만 남고 다른 글은 숨는다", () => {
    expect(
      isPostTranslationRowVisible({ ...base, serviceNotConfigured: true, state: "error" })
    ).toBe(true);
    expect(
      isPostTranslationRowVisible({ ...base, serviceNotConfigured: true, state: "idle" })
    ).toBe(false);
  });
});
