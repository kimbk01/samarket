import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "../../..");

describe("admin community posts topic identity filter", () => {
  it("filters by topic_slug only; category query is alias not enum column", () => {
    // 정보 공유 3단계(C6): 목록 조건은 목록 GET·일괄 처리 공용 함수로 옮김 — 두 파일을 함께 본다
    const src =
      readFileSync(join(root, "app/api/admin/community/engine/posts/route.ts"), "utf8") +
      readFileSync(join(root, "lib/admin/community-admin/community-post-list-filter.ts"), "utf8");
    expect(src).toContain('q.eq("topic_slug", f.topicFilter)');
    expect(src).not.toMatch(/else if \(category\)\s*q\s*=\s*q\.eq\("category"/);
    expect(src).toContain("legacy alias for topic slug");
  });
});
