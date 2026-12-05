import { describe, expect, it } from "vitest";
import { collectPostImageSizeKeys, postImageAspectRatio, postImageSizeKey } from "@/lib/community/post-image-sizes";

const BASE = "https://abc.supabase.co/storage/v1/object/public/post-images/";

describe("글 사진 원래 크기 (info-share-read 2026-12-05)", () => {
  it("DIBAY post-images 주소만 키가 된다 — 외부 주소·다른 저장소는 null", () => {
    expect(postImageSizeKey(`${BASE}u1/community/a.webp`)).toBe("u1/community/a.webp");
    expect(postImageSizeKey(`${BASE}u1/community/a.webp?width=640`)).toBe("u1/community/a.webp");
    expect(postImageSizeKey("https://example.com/a.jpg")).toBeNull();
    expect(postImageSizeKey("")).toBeNull();
  });

  it("렌더 주소(render/image)도 같은 키", () => {
    expect(postImageSizeKey("https://abc.supabase.co/storage/v1/render/image/public/post-images/u1/community/a.webp?width=1280")).toBe(
      "u1/community/a.webp"
    );
  });

  it("여러 주소 → 겹침 없는 정렬 키", () => {
    expect(collectPostImageSizeKeys([`${BASE}b.webp`, `${BASE}a.webp`, `${BASE}b.webp`, "https://x.com/c.jpg", null])).toEqual([
      "a.webp",
      "b.webp",
    ]);
  });

  it("크기가 있으면 「가로 / 세로」, 모르면 null(예전 고정 자리)", () => {
    const sizes = { "u1/community/a.webp": [1080, 1440] as const };
    expect(postImageAspectRatio(sizes, `${BASE}u1/community/a.webp`)).toBe("1080 / 1440");
    expect(postImageAspectRatio(sizes, `${BASE}u1/community/zz.webp`)).toBeNull();
    expect(postImageAspectRatio(null, `${BASE}u1/community/a.webp`)).toBeNull();
  });
});
