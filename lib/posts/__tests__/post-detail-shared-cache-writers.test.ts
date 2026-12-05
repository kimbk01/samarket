/**
 * 글 상세 공유 캐시 (설계 2026-12-01 §4 1단계) — 글을 바꾸는 모든 지점이 캐시를 지운다.
 * 새 쓰기 지점이 생기면 이 시험이 실패한다 → 그 지점에 지우기를 넣거나, 상세에 보이지 않는 열만 바꾸면 아래 예외에 이유와 확인 조건을 적는다.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["app", "lib", "services"];

function listSourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name === "__tests__" || name === "node_modules") continue;
        walk(p);
      } else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
  };
  for (const r of ROOTS) walk(join(process.cwd(), r));
  return out;
}

const rel = (p: string) => p.slice(process.cwd().length + 1);

/** 거래 글 행을 바꾸는 코드 — 표 직접 쓰기 + 거래 글을 바꾸는 DB 함수 */
const TRADE_WRITE = [
  /from\(\s*(POSTS_TABLE_WRITE|"posts"|'posts')\s*\)\s*\.(update|delete|upsert)\(/,
  /(?:\.rpc\(\s*|callTradeAdminRpc\(\s*[\w.]+\s*,\s*)"(admin_decide_trade_report|admin_trade_post_edit|admin_trade_post_moderate)"/,
];
/** 라운지 글 행을 바꾸는 코드 */
const COMMUNITY_WRITE = [
  /from\(\s*("community_posts"|'community_posts')\s*\)\s*\.(insert|update|delete|upsert)\(/,
  /** 댓글 수(동네 피드 카드)가 바뀌는 댓글 쓰기 — 2단계 */
  /from\(\s*("community_comments"|'community_comments')\s*\)\s*\.(insert|update|delete|upsert)\(/,
  /\.rpc\(\s*"(admin_community_report_decide|admin_set_community_post_pin|community_import_publish)"/,
  /\.rpc\(\s*ADMIN_COMMUNITY_POST_MODERATE_RPC/,
];

/** 광고 주문(point_promotion_orders)을 바꾸는 DB 함수 — 운영 조회 2026-12-01 */
const PROMOTION_WRITE_RPCS = [
  "admin_ad_delete",
  "admin_ad_undelete",
  "admin_promotion_end",
  "admin_promotion_extend_free",
  "admin_promotion_pause",
  "admin_promotion_resume",
  "admin_promotion_set_end",
  "admin_trade_promotion_approve",
  "admin_trade_promotion_end",
  "admin_trade_promotion_pause",
  "admin_trade_promotion_reject",
  "admin_trade_promotion_resume",
  "community_promotion_orders_expire",
  "community_promotion_sync_post",
  "expire_point_promotion_orders",
  "expire_trade_promotion_orders",
  "purchase_member_community_promotion",
  "purchase_member_content_promotion",
  "purchase_member_content_promotion_v2",
  "request_trade_promotion_review",
  "trade_promotion_sync_listing",
];

const TRADE_CLEAR = /invalidateTradePostDetailSharedCache\(|invalidateAllPostDetailSharedCaches\(/;
/** `clearInfoShareAppCaches` = 정보 공유 어드민 저장 뒤 앱 캐시 단일 경로(글 상세 전체·글 목록 태그 포함 · 6단계 F6) */
const COMMUNITY_CLEAR =
  /invalidateCommunityPostDetailSharedCache\(|invalidateAllCommunityPostDetailSharedCache\(|invalidateAllPostDetailSharedCaches\(|invalidateCommunityFeedPageSharedCache\(|clearInfoShareAppCaches\(/;

/** 상세 첫 화면에 보이지 않는 열만 바꾸는 쓰기 — 이유와 함께, 조건이 깨지면 시험 실패 */
const TRADE_EXEMPT: Record<string, { why: string; still: (src: string) => boolean }> = {
  "app/api/posts/[postId]/increment-view/route.ts": {
    why: "조회수만 +1 — 지금 숫자는 이 응답이 화면에 돌려준다(설계 §6)",
    still: (s) => (s.match(/\.update\(/g) ?? []).length === 1 && /\.update\(\{ view_count: next \+ 1 \}\)/.test(s),
  },
  "lib/trade/maybe-auto-promote-trade-listing-negotiating.ts": {
    why: "자동 「문의중」 쓰기가 꺼져 있음(P-1)",
    still: (s) => /TRADE_LISTING_AUTO_NEGOTIATING_DISABLED = true;/.test(s),
  },
};
const COMMUNITY_EXEMPT: Record<string, { why: string; still: (src: string) => boolean }> = {
  "app/api/community/reports/route.ts": {
    why: "신고 수(report_count)만 — 상세에 보이지 않음",
    still: (s) =>
      [...s.matchAll(/from\("community_posts"\)\s*\.update\(([^)]*)\)/g)].every((m) => /^\{\s*report_count:/.test(m[1])),
  },
  "lib/community/community-post-image-gc.server.ts": {
    why: "삭제된 글의 사진 정리 표시만 — 삭제 글은 상세에 안 보임",
    still: (s) =>
      [...s.matchAll(/from\("community_posts"\)\s*\.update\(([^)]*)\)/g)].every((m) =>
        /^\{\s*deleted_images_purged_at:/.test(m[1])
      ),
  },
};

function writersOf(patterns: RegExp[]): string[] {
  return listSourceFiles()
    .filter((f) => {
      const s = readFileSync(f, "utf8");
      return patterns.some((rx) => rx.test(s));
    })
    .map(rel)
    .sort();
}

describe("글 상세 공유 캐시 — 쓰기 지점마다 지우기", () => {
  it("거래 글을 바꾸는 모든 파일이 거래 상세 캐시를 지운다", () => {
    const writers = writersOf(TRADE_WRITE);
    expect(writers.length).toBeGreaterThan(10);
    const missing = writers.filter((f) => !TRADE_EXEMPT[f] && !TRADE_CLEAR.test(readFileSync(f, "utf8")));
    expect(missing).toEqual([]);
  });

  it("라운지 글을 바꾸는 모든 파일이 라운지 상세 캐시를 지운다", () => {
    const writers = writersOf(COMMUNITY_WRITE);
    expect(writers.length).toBeGreaterThan(10);
    const missing = writers.filter((f) => !COMMUNITY_EXEMPT[f] && !COMMUNITY_CLEAR.test(readFileSync(f, "utf8")));
    expect(missing).toEqual([]);
  });

  it("예외 파일은 지금도 예외 조건을 지킨다(조건이 깨지면 지우기를 넣어야 함)", () => {
    for (const [f, e] of [...Object.entries(TRADE_EXEMPT), ...Object.entries(COMMUNITY_EXEMPT)]) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      expect({ f, ok: e.still(src) }).toEqual({ f, ok: true });
    }
  });

  it("거래 신고로 글을 숨기면 DB 함수와 같은 글(product_id 우선)의 캐시를 지운다", () => {
    const s = readFileSync(join(process.cwd(), "lib/admin/trade-admin/trade-report-decision.ts"), "utf8");
    expect(s).toMatch(/res\.data\.post_hidden === true/);
    expect(s).toMatch(/invalidateTradePostDetailSharedCache\(\[rep\.product_id \?\? rep\.target_id/);
  });

  it("회원 본인·관리자 프로필 변경은 판매자 공개 정보 캐시도 지운다", () => {
    for (const f of [
      "lib/profile/profile-response-cache.ts",
      "app/api/admin/users/[id]/route.ts",
      "app/api/admin/member-profile-content/[id]/route.ts",
    ]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).toMatch(/invalidateTradeSellerPublicSharedCache\(\[userId\]\)/);
    }
  });

  it("광고 주문을 바꾸는 모든 파일이 광고 여부 캐시를 지운다", () => {
    const writers = writersOf([
      /from\(\s*"point_promotion_orders"\s*\)\s*\.(update|insert|delete|upsert)\(/,
      new RegExp(`"(${PROMOTION_WRITE_RPCS.join("|")})"`),
      // 돈 처리 함수 「이름 목록」(재감사 v2 §4-1 돈 가드 정적 검사용)은 쓰기가 아니다 — 함수를 부르지 않는다
    ]).filter((f) => f !== "lib/admin/access/admin-money-action-list.ts");
    expect(writers.length).toBeGreaterThanOrEqual(9);
    const missing = writers.filter((f) => !/invalidatePromotionLiveSharedCache\(\)/.test(readFileSync(f, "utf8")));
    expect(missing).toEqual([]);
  });

  it("라운지 좋아요·글 수정은 상세 캐시를 지운다(수정은 사진 저장 전에)", () => {
    const like = readFileSync(join(process.cwd(), "app/api/community/posts/[postId]/like/route.ts"), "utf8");
    /** POST(DB 함수 경로) · POST 예전 경로(함수 없는 DB) · DELETE */
    expect((like.match(/invalidateCommunityPostDetailSharedCache\(\[id\]\)/g) ?? []).length).toBe(3);
    const edit = readFileSync(join(process.cwd(), "app/api/community/neighborhood-posts/[postId]/route.ts"), "utf8");
    const patch = edit.slice(edit.indexOf("export async function PATCH"), edit.indexOf("export async function DELETE"));
    expect(patch.indexOf("invalidateCommunityPostDetailSharedCache([id])")).toBeGreaterThan(patch.indexOf('"post_save_failed"'));
    expect(patch.indexOf("invalidateCommunityPostDetailSharedCache([id])")).toBeLessThan(patch.indexOf('"image_save_failed"'));
  });

  it("라운지 글 상세 지우기는 동네 피드 글 목록도 함께 지운다", () => {
    const m = readFileSync(join(process.cwd(), "lib/posts/post-detail-shared-cache.server.ts"), "utf8");
    const fn = m.slice(m.indexOf("export function invalidateCommunityPostDetailSharedCache"));
    expect(fn.slice(0, fn.indexOf("\n}\n"))).toContain("COMMUNITY_FEED_PAGE_SHARED_TAG");
    for (const name of ["invalidateAllPostDetailSharedCaches", "invalidateAllCommunityPostDetailSharedCache"]) {
      const f = m.slice(m.indexOf(`export function ${name}`));
      expect(f.slice(0, f.indexOf("\n}\n"))).toContain("COMMUNITY_FEED_PAGE_SHARED_TAG");
    }
  });

  it("데이터 초기화는 글 상세 캐시 전체를 지운다", () => {
    for (const f of ["lib/admin/data-reset/execute.ts", "lib/admin/prelaunch-reset/execute.ts"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).toMatch(/invalidateAllPostDetailSharedCaches\(\)/);
    }
  });
});
