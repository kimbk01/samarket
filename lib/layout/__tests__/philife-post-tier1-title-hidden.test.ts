/**
 * 라운지 글 주소의 기본 머리줄 — 제목은 화면 읽기에만 (실기 2026-12-06 Samsung: 「‹ 정보 공유」 → 글이 붙으면 「‹」 로 바뀜).
 * 실제 읽기 머리줄(`CommunityPostDetailHeader`)은 주제 글자를 숨기므로, 기본 머리줄도 같은 모양이어야 교체 때 머리줄이 바뀌지 않는다.
 */
import { describe, expect, it } from "vitest";
import { resolveMainTier1Subpage } from "@/lib/layout/resolve-main-tier1";

const POST = "9efdc0d9-1a7a-44d3-b78b-66025208d9f3";

describe("라운지 글 기본 머리줄 제목 숨김", () => {
  it("/philife/:id 와 /community/posts/:id 는 제목 값은 있고(화면 읽기·제목 계약) 화면에서는 숨긴다", () => {
    for (const path of [`/philife/${POST}`, `/community/posts/${POST}`]) {
      const r = resolveMainTier1Subpage(path, "");
      expect(r?.titleText).toBe("tier1_community");
      expect(r?.titleVisuallyHidden).toBe(true);
    }
  });

  it("다른 라운지 하위 화면은 제목을 그대로 보인다", () => {
    expect(resolveMainTier1Subpage("/philife/my", "")?.titleVisuallyHidden).toBeUndefined();
  });

});
