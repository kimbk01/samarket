import { describe, expect, it } from "vitest";
import { buildPostListPreviewModel } from "@/lib/posts/post-list-preview-model";

/** 검색 감사 S3 — 서버 본문 화면 hydration 첫 렌더는 「N분 전」 없이(지금 시각 기준이라 서버와 달라짐) */
describe("buildPostListPreviewModel omitTimeAgo", () => {
  const post = { id: "x", title: "의자", price: 100, created_at: new Date(Date.now() - 3_600_000).toISOString(), type: "trade" };
  it("기본은 시간 표시 포함, omitTimeAgo 면 빠짐", () => {
    const a = JSON.stringify(buildPostListPreviewModel(post, { currency: "PHP", locale: "ko" }));
    const b = JSON.stringify(buildPostListPreviewModel(post, { currency: "PHP", locale: "ko", omitTimeAgo: true }));
    expect(a).toMatch(/시간 전|hour/);
    expect(b).not.toMatch(/시간 전|hour/);
  });
});
