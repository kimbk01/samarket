import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { postTranslationMessages } from "@/lib/i18n/catalog/post-translation";
import type { UsePostTranslation } from "@/lib/post-translation/use-post-translation.client";

/** 「번역 보기」 버튼 시안 v3 (Owner 「시안대로 진행」 2026-12-04) — 상태별 모양·문구·한영 너비 */
const lang = vi.hoisted(() => ({ current: "ko" as "ko" | "en" }));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    language: lang.current,
    t: (k: string) => (postTranslationMessages[lang.current] as Record<string, string>)[k] ?? k,
  }),
}));

import { PostTranslationToggle } from "@/components/post-translation/PostTranslationToggle";

function view(p: Partial<UsePostTranslation>, language: "ko" | "en" = "ko") {
  lang.current = language;
  const translation = {
    offered: true,
    state: "idle",
    sourceLang: "en",
    errorKind: null,
    translation: null,
    translate: () => {},
    showOriginal: () => {},
    ...p,
  } as unknown as UsePostTranslation;
  return renderToStaticMarkup(<PostTranslationToggle translation={translation} />);
}

describe("PostTranslationToggle v3", () => {
  it("기본 = DIBAY 녹색 채움 「번역 보기」 · 누르면 진한 녹색 + 93% 축소", () => {
    const html = view({});
    expect(html).toContain("번역 보기");
    expect(html).toContain("bg-sam-primary ");
    expect(html).toContain("active:bg-sam-primary-active");
    expect(html).toContain("active:scale-[0.93]");
    // 네 상태 라벨을 한 칸에 겹쳐 그려 너비 고정 — 지금 상태만 보이고 나머지는 자리만 차지
    expect(html.match(/col-start-1 row-start-1/g)?.length).toBe(4);
    expect(html.match(/invisible/g)?.length).toBe(3);
  });

  it("번역 중 = 앱 공용 스피너(녹색 글자색) + 「번역 중…」 · 다시 누를 수 없음", () => {
    const html = view({ state: "loading" });
    expect(html).toContain("번역 중…");
    expect(html).toContain("sam-spinner--current");
    expect(html).toContain("text-sam-primary");
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain(" disabled");
    expect(html).not.toContain("active:scale");
    expect(html.match(/sam-spinner--current/g)?.length).toBe(1);
  });

  it("번역됨 = 흰 바탕 녹색 테두리 「원문 보기」 + 아래 「영어에서 번역됨」", () => {
    const html = view({ state: "translated" });
    expect(html).toContain("원문 보기");
    expect(html).toContain("bg-sam-surface");
    expect(html).toContain("영어에서 번역됨");
    // 문구는 버튼 너비 안에서 줄바꿈 — 옆 칸을 밀지 않는다
    expect(html).toContain("w-0 min-w-full");
  });

  it("실패 — 다시 시도할 수 있으면 녹색 「다시 시도」, 서비스 미설정이면 버튼 없이 이유만", () => {
    const retry = view({ state: "error", errorKind: "failed" });
    expect(retry).toContain("다시 시도");
    expect(retry).toContain("번역하지 못했어요");
    const off = view({ state: "error", errorKind: "unavailable" });
    expect(off).not.toContain("<button");
    expect(off).toContain("지금은 번역할 수 없어요");
  });

  it("영어 앱 = 영어 문구 (너비는 가장 긴 영어 라벨로 같은 방식)", () => {
    expect(view({}, "en")).toContain("See translation");
    expect(view({ state: "loading" }, "en")).toContain("Translating…");
    expect(view({ state: "translated", sourceLang: "ko" }, "en")).toContain("Translated from Korean");
  });

  it("번역 대상이 아니면 아무것도 그리지 않는다", () => {
    expect(view({ offered: false })).toBe("");
  });
});
