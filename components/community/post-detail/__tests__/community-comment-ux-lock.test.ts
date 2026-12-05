import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd());

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("community comment UX lock", () => {
  it("does not wire community comment ids to legacy createCommunityCommentReport", () => {
    const item = read("components/community/post-detail/CommunityCommentItem.tsx");
    const section = read("components/community/post-detail/CommunityCommentSection.tsx");
    const detail = read("components/community/CommunityDetail.tsx");
    expect(item).not.toContain("createCommunityCommentReport");
    expect(section).not.toContain("createCommunityCommentReport");
    expect(detail).not.toMatch(/createCommunityCommentReport/);
    expect(detail).toContain("createCommunityFeedCommentReport");
    /** 행 메뉴는 목록의 공용 하단 시트 하나 (라운지 댓글 SSOT 감사 L18) */
    expect(section).toContain("onCommentReport");
    expect(section).toContain("DibayActionSheet");
    expect(item).not.toContain("community_comment_actions_ellipsis");
    expect(section).toContain("community_comment_copy");
    expect(item).toContain("community_comment_more_aria");
  });

  it("keeps like-only and parent_id reply tree", () => {
    const item = read("components/community/post-detail/CommunityCommentItem.tsx");
    const hook = read("hooks/use-philife-post-comments.ts");
    expect(item).toContain("community_stat_likes");
    expect(item).not.toMatch(/dislike|반대/);
    expect(item).toContain("min(depth, MAX_VISUAL_DEPTH) * INDENT_PX");
    expect(item).toContain("const MAX_VISUAL_DEPTH = 2");
    expect(item).toContain("const INDENT_PX = 12");
    expect(hook).toContain("philifePostCommentLikeUrl");
    expect(hook).toContain("parentId");
    expect(hook).toContain("fetchPhilifePostCommentTree");
  });

  it("uses POST comment id for focus and does not scroll to endRef", () => {
    const hook = read("hooks/use-philife-post-comments.ts");
    const section = read("components/community/post-detail/CommunityCommentSection.tsx");
    expect(hook).toContain("data.id");
    expect(hook).toContain("setFocusCommentId(createdId)");
    expect(hook).not.toContain("scrollSig");
    expect(section).not.toContain("scrollToBottomSignal");
    expect(section).not.toContain("endRef");
    expect(section).toContain("comment-${revealId}");
  });

  it("separates loading empty and error list states", () => {
    const section = read("components/community/post-detail/CommunityCommentSection.tsx");
    const hook = read("hooks/use-philife-post-comments.ts");
    expect(section).toContain('listState === "error"');
    // 내용 없이 실패 = 표준 실패 화면(network-error-ui-ssot §7-23) — 자체 문구·버튼 상자 없음
    expect(section).toContain("<LoadFailureState");
    expect(section).not.toContain("community_comments_load_error");
    expect(section).toContain("community_comment_first");
    expect(hook).toContain("retryComments");
    expect(hook).toContain("setLoadError(true)");
  });

  it("composer uses textarea grow without Enter submit and without nested item cards", () => {
    const composer = read("components/community/post-detail/CommunityCommentComposerForm.tsx");
    const section = read("components/community/post-detail/CommunityCommentSection.tsx");
    expect(composer).toContain("textarea");
    expect(composer).toContain("max-h-[7.5rem]");
    expect(composer).toContain("scrollHeight");
    expect(composer).toContain("CM_COMMENT_COMPOSER_FIELD_CLASS");
    expect(composer).toContain("COMPOSER_MIN_PX = 40");
    expect(composer).not.toContain("min-h-[3.25rem]");
    expect(composer).not.toMatch(/e\.key === \"Enter\"/);
    expect(section).toContain("divide-y divide-[var(--cm-border)]");
    expect(section).not.toContain("rounded-2xl border border-[var(--cm-border)] bg-[var(--cm-page-bg)] p-2");
  });
});
