import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("admin community operator console contract", () => {
  it("posts list route enriches author_label", () => {
    const posts = read("app/api/admin/community/engine/posts/route.ts");
    expect(posts).toMatch(/author_label/);
    expect(posts).toMatch(/formatAdminMemberLabel/);
    expect(posts).toMatch(/report_count/);
    expect(posts).toMatch(/period/);
  });

  it("community-reports PATCH has no sanctions writer", () => {
    const patch = read("app/api/admin/community-reports/[id]/route.ts");
    expect(patch).toMatch(/admin_memo/);
    expect(patch).toMatch(/status/);
    expect(patch).not.toMatch(/sanction/i);
    expect(patch).not.toMatch(/banUser/i);
    expect(patch).not.toMatch(/createSanction/i);
  });

  it("comments route filters topic in the DB page RPC and has no report CTA writer", () => {
    const list = read("app/api/admin/community/engine/comments/route.ts");
    // R7: 주제 필터 = RPC 안의 community_posts.topic_slug 조건 (예전 글 id 수집 후 in(≤500) 제거)
    // 인자 조립은 일괄 「검색 결과 전체」와 같은 함수 (정보 공유 3단계 재감사 14)
    expect(list).toMatch(/communityCommentPageRpcArgs\(filter/);
    expect(read("lib/admin/community-admin/community-comment-list-filter.ts")).toMatch(/p_topic_slug: f\.topicSlug/);
    expect(list).not.toMatch(/collectCommunityPostIdsForTopicSlug/);
    expect(list).toMatch(/author_label/);
    expect(list).toMatch(/topicFilterTruncated/);
    expect(list).not.toMatch(/createReport/i);
    // Admin Ops SSOT: READ community_reports for reported filter + report_count (batch).
    // Must not write/create reports from this comments list route.
    expect(list).toMatch(/community_reports/);
    expect(list).toMatch(/report_count/);
    expect(list).not.toMatch(/\.insert\(/);
    expect(list).not.toMatch(/\.update\(/);
    expect(list).not.toMatch(/\.delete\(/);

    const ui = read("components/admin/community/AdminCommunityCommentsPage.tsx");
    expect(ui).toMatch(/report_count/);
    expect(ui).toMatch(/admin\/community\/reports/);
    expect(ui).toMatch(/admin_community_topic_filter_truncated/);
  });

  it("AdminCommunityReportsPage does not call sanctions", () => {
    const reports = read("components/admin/community/AdminCommunityReportsPage.tsx");
    expect(reports).not.toMatch(/sanction/i);
    expect(reports).toMatch(/\/api\/admin\/community-reports\//);
    expect(reports).toMatch(/admin_feed_reports_col_reporter/);
    expect(reports).toMatch(/admin_community_target_type_post/);
  });

  it("menu label keys exist for community categories", () => {
    const menu = read("components/admin/admin-menu.ts");
    expect(menu).toMatch(/admin_menu_community_topics/);
    expect(menu).toMatch(/admin_menu_community_posts/);
    expect(menu).toMatch(/admin_menu_community_comments/);
    expect(menu).toMatch(/admin_menu_community_reports/);

    /** 언어 SSOT S5: 키당 원본 1곳 — 특정 카탈로그 파일이 아니라 ko·en 정의 여부로 확인 */
    for (const key of [
      "admin_menu_community_topics",
      "admin_menu_community_posts",
      "admin_menu_community_comments",
      "admin_menu_community_reports",
    ] as const) {
      expect(MESSAGES.ko[key], key).toBeTruthy();
      expect(MESSAGES.en[key], key).toBeTruthy();
    }
  });

  it("home summary module exists", () => {
    const summary = read("lib/admin-community/home-summary.ts");
    expect(summary).toMatch(/loadAdminCommunityHomeSummary/);
    expect(summary).toMatch(/todayPosts/);
    expect(summary).toMatch(/pendingReports/);

    // C-36: 미사용 AdminCommunityHomePage 제거 — 대시보드는 지표 레지스트리(community-metrics)를 쓴다.
  });

  it("admin post detail route and list hard-delete via W1 bulk bar (ARO-OPS-UX-001-W3)", () => {
    const detailPage = read("app/admin/community/posts/[postId]/page.tsx");
    expect(detailPage).toMatch(/AdminCommunityPostDetailPage/);
    const detail = read("components/admin/community/AdminCommunityPostDetailPage.tsx");
    expect(detail).toMatch(/\/api\/admin\/community\/engine\/posts\//);
    expect(detail).toMatch(/AdminTechDetails/);
    // 정보 공유 설계 v2 §5-4 (3단계): 머리 줄 「앱에서 보기」 라벨 키
    expect(detail).toMatch(/admin_info_share_e_view_in_app/);

    // 설계 v2 §C-5: hard delete = 선택 → 일괄 처리 줄 「영구 삭제」(L3 시트, 최고 관리자).
    const postsUi = read("app/admin/community/posts/AdminPostsPageContent.tsx");
    expect(postsUi).not.toMatch(/admin_community_danger_zone/);
    expect(postsUi).toMatch(/data-community-posts-bulk-bar/);
    expect(postsUi).toMatch(/\/api\/admin\/community\/engine\/posts\/bulk-delete/);
    expect(postsUi).toMatch(/영구 삭제/);
    expect(postsUi).toMatch(/author_label/);
    expect(postsUi).toMatch(/\/admin\/community\/posts\//);
  });
});
