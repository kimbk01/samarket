/**
 * 정보 공유 5단계 — 알림 범위판 (설계 §4-4 D5 · §5-3 S12 · §5-4 · 시안 §4-9).
 * 받는 사람 「정보 공유 회원 / 최근 활동 / 회원 지정 / 이 글 작성자」 · 서버 범위 검사 · 보낸 알림 서비스 구분.
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_INPUT_TARGETS,
  mergeCampaignPatchOverRow,
  parseCampaignWriteInput,
} from "@/lib/admin/notification-campaigns/campaign-input";
import {
  campaignTargetUsesActiveSince,
  countCampaignTargetMembers,
  fetchCampaignProfileScanSlice,
} from "@/lib/admin/notification-campaigns/campaign-target-scan";
import {
  COMMUNITY_SCOPE_CAMPAIGN_TARGETS,
  isTargetAllowedForServiceDomain,
  parseCampaignServiceDomain,
} from "@/lib/admin/notification-campaigns/campaign-service-domain";
import {
  campaignListQueryToSearchParams,
  parseCampaignListQuery,
} from "@/lib/admin/notification-campaigns/campaign-status-machine";
import {
  communityNotifyMemberHref,
  communityNotifyPostAuthorHref,
} from "@/lib/admin-community/community-notification-links";
import { resolveCommunityPostAuthorTarget } from "@/lib/admin/notification-campaigns/campaign-post-author.server";
import { toCommunityAuthorPost } from "@/components/admin/community/notifications/CommunityPostAuthorPicker";

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const baseBody = {
  title: "공지",
  body: "내용",
  type: "notice",
  deeplink_url: "/philife",
  target_payload: { destination: "app_route" },
};

describe("대상 입력 검사", () => {
  it("새 대상 2개를 받고 공통 대상도 그대로 받는다", () => {
    expect(CAMPAIGN_INPUT_TARGETS.has("community_members")).toBe(true);
    expect(CAMPAIGN_INPUT_TARGETS.has("community_active")).toBe(true);
    expect(CAMPAIGN_INPUT_TARGETS.has("all")).toBe(true);
    const r = parseCampaignWriteInput({ ...baseBody, target_type: "community_members", service_domain: "community" });
    expect(r.ok ? r.fields : r.error).toMatchObject({ target_type: "community_members", service_domain: "community" });
  });

  it("정보 공유 범위 알림은 공통 대상(전체)을 서버가 거부한다", () => {
    const r = parseCampaignWriteInput({ ...baseBody, target_type: "all", service_domain: "community" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("scope_target_not_allowed");
  });

  it("범위 검사 함수 — 범위 없음은 모두 통과, community 는 3종만", () => {
    expect(isTargetAllowedForServiceDomain(null, "all")).toBe(true);
    for (const t of COMMUNITY_SCOPE_CAMPAIGN_TARGETS) expect(isTargetAllowedForServiceDomain("community", t)).toBe(true);
    expect(isTargetAllowedForServiceDomain("community", "region")).toBe(false);
    expect(isTargetAllowedForServiceDomain("community", "active_users")).toBe(false);
    expect(parseCampaignServiceDomain("community")).toBe("community");
    expect(parseCampaignServiceDomain("trade")).toBeNull();
  });

  it("수정 요청 본문으로 서비스 구분을 바꿀 수 없다 — 행 값 유지", () => {
    const merged = mergeCampaignPatchOverRow(
      { title: "a", body: "b", type: "notice", target_type: "community_members", service_domain: "community" },
      { service_domain: null, target_type: "all" }
    );
    expect(merged.body.service_domain).toBe("community");
    const r = parseCampaignWriteInput(merged.body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("scope_target_not_allowed");
  });
});

type RpcCall = { fn: string; args: Record<string, unknown> };
function rpcSvc(calls: RpcCall[], result: { data: unknown; error: { message: string } | null }) {
  return {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return Promise.resolve(result);
    },
    from() {
      throw new Error("community targets must not scan tables directly");
    },
  } as never;
}

describe("대상 계산 (SQL 함수)", () => {
  it("정보 공유 회원 — 기준 시각 없이 커서·쪽 크기를 넘긴다", async () => {
    const calls: RpcCall[] = [];
    const ids = await fetchCampaignProfileScanSlice(
      rpcSvc(calls, { data: [{ user_id: "u1" }, { user_id: "u2" }], error: null }),
      { target_type: "community_members", segment_region_code: null },
      "u0",
      120
    );
    expect(ids).toEqual(["u1", "u2"]);
    expect(calls).toEqual([
      { fn: "admin_community_campaign_audience", args: { p_active_since: null, p_limit: 120, p_after: "u0" } },
    ]);
  });

  it("최근 활동 — 회차에 고정한 기준 시각을 쓴다", async () => {
    const calls: RpcCall[] = [];
    await fetchCampaignProfileScanSlice(
      rpcSvc(calls, { data: [], error: null }),
      { target_type: "community_active", segment_region_code: null },
      null,
      50,
      { activeSince: "2026-11-02T00:00:00.000Z" }
    );
    expect(calls[0]?.args).toEqual({ p_active_since: "2026-11-02T00:00:00.000Z", p_limit: 50, p_after: null });
    expect(campaignTargetUsesActiveSince("community_active")).toBe(true);
    expect(campaignTargetUsesActiveSince("community_members")).toBe(false);
  });

  it("함수 오류는 발송에서 「대상 없음」이 아니라 오류로 올린다", async () => {
    const calls: RpcCall[] = [];
    await expect(
      fetchCampaignProfileScanSlice(
        rpcSvc(calls, { data: null, error: { message: "boom" } }),
        { target_type: "community_members", segment_region_code: null },
        null,
        10,
        { throwOnError: true }
      )
    ).rejects.toThrow("target_scan_failed");
  });

  it("인원 수 — count 함수 1번", async () => {
    const calls: RpcCall[] = [];
    const n = await countCampaignTargetMembers(
      rpcSvc(calls, { data: 42, error: null }),
      { target_type: "community_members", segment_region_code: null },
      []
    );
    expect(n).toBe(42);
    expect(calls[0]).toEqual({ fn: "admin_community_campaign_audience_count", args: { p_active_since: null } });
  });
});

describe("보낸 알림 서비스 구분", () => {
  it("목록 주소 domain=community 를 읽고 다시 쓴다 · 모르는 값은 버린다", () => {
    const q = parseCampaignListQuery(new URLSearchParams("domain=community"));
    expect(q.domain).toBe("community");
    expect(campaignListQueryToSearchParams(q).get("domain")).toBe("community");
    expect(parseCampaignListQuery(new URLSearchParams("domain=x")).domain).toBeUndefined();
  });

  it("목록 거르기는 service_domain 칸으로", () => {
    expect(read("lib/admin/notification-campaigns/campaign-list-service.ts")).toMatch(
      /if \(q\.domain\) b = b\.eq\("service_domain", q\.domain\)/
    );
  });

  it("만들기는 community 일 때만 칸을 쓴다 (공통은 칸 없는 DB 에서도 동작)", () => {
    expect(read("lib/admin/notification-campaigns/campaign-create-service.ts")).toMatch(
      /\.\.\.\(input\.service_domain \? \{ service_domain: input\.service_domain \} : \{\}\)/
    );
  });
});

describe("마이그레이션 구조", () => {
  const sql = read("supabase/migrations/20271202250300_notification_campaign_community_targets.sql");

  it("CHECK 를 지우고 기존 6개 + 새 2개로 다시 만든다", () => {
    expect(sql).toMatch(/drop constraint if exists admin_notification_campaigns_target_type_check/);
    const m = sql.match(/add constraint admin_notification_campaigns_target_type_check check \(\s*target_type in \(([^)]*)\)/);
    expect(m).toBeTruthy();
    const values = (m?.[1] ?? "").match(/'([a-z_]+)'/g)?.map((v) => v.replace(/'/g, "")) ?? [];
    expect(values.sort()).toEqual(
      ["active_users", "all", "community_active", "community_members", "marketing_opt_in", "region", "segment", "selected_users"].sort()
    );
  });

  it("service_domain 칸 · community 만 허용", () => {
    expect(sql).toMatch(/add column if not exists service_domain text null/);
    expect(sql).toMatch(/service_domain is null or service_domain in \('community'\)/);
  });

  it("대상 함수는 service_role 만 · 가져오기 계정 제외 · 삭제 글 제외", () => {
    expect(sql).toMatch(/revoke all on function public\.admin_community_campaign_audience\(timestamptz, integer, uuid\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.admin_community_campaign_audience\(timestamptz, integer, uuid\) to service_role/);
    expect(sql).toMatch(/grant execute on function public\.admin_community_campaign_audience_count\(timestamptz\) to service_role/);
    expect(sql).toMatch(/community_import_principal/);
    expect(sql).toMatch(/status <> 'deleted'/);
  });
});

function postSvc(row: Record<string, unknown> | null, error: { message: string } | null = null) {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    select: () => q,
    eq: () => q,
    maybeSingle: () => Promise.resolve({ data: row, error }),
  });
  return { from: (t: string) => (expect(t).toBe("community_posts"), q) } as never;
}

const POST_ID = "11111111-2222-3333-4444-555555555555";

describe("이 글 작성자 — 서버가 글에서 받는 사람을 정한다", () => {
  it("회원 글이면 작성자 1명", async () => {
    const r = await resolveCommunityPostAuthorTarget(
      postSvc({ id: POST_ID, user_id: "author-1", origin_kind: "member", status: "active", title: "그랜드 오픈" }),
      POST_ID
    );
    expect(r).toEqual({ ok: true, userId: "author-1", postId: POST_ID, title: "그랜드 오픈" });
  });

  it("없는 글·삭제 글·가져온 글·잘못된 id·조회 실패는 거부", async () => {
    expect((await resolveCommunityPostAuthorTarget(postSvc(null), POST_ID)).ok).toBe(false);
    const del = await resolveCommunityPostAuthorTarget(postSvc({ id: POST_ID, user_id: "a", status: "deleted" }), POST_ID);
    expect(del).toMatchObject({ ok: false, error: "author_post_not_found" });
    const imp = await resolveCommunityPostAuthorTarget(
      postSvc({ id: POST_ID, user_id: "principal", origin_kind: "imported", status: "active" }),
      POST_ID
    );
    expect(imp).toMatchObject({ ok: false, error: "author_post_no_member_author" });
    expect(await resolveCommunityPostAuthorTarget(postSvc(null), "not-a-uuid")).toMatchObject({ ok: false, status: 400 });
    expect(await resolveCommunityPostAuthorTarget(postSvc(null, { message: "x" }), POST_ID)).toMatchObject({
      ok: false,
      error: "author_post_lookup_failed",
    });
  });

  it("만들기·수정 API — 정보 공유 + 회원 지정일 때만, 받는 사람을 작성자로 덮어쓴다", () => {
    for (const f of [
      "app/api/admin/notification-campaigns/route.ts",
      "app/api/admin/notification-campaigns/[campaignId]/route.ts",
    ]) {
      const src = read(f);
      expect(src).toMatch(/service_domain !== "community" \|\| [a-z.]*target_type !== "selected_users"/);
      expect(src).toMatch(/resolveCommunityPostAuthorTarget\(svc, body\.author_post_id\)/);
      expect(src).toMatch(/target_user_ids = \[author\.userId\]/);
    }
  });

  it("글 고르기 — 회원 글만 후보", () => {
    expect(toCommunityAuthorPost({ id: "p", user_id: "u", origin_kind: "member", title: "t", author_label: "A" })).toEqual({
      postId: "p",
      title: "t",
      userId: "u",
      authorLabel: "A",
    });
    expect(toCommunityAuthorPost({ id: "p", user_id: "u", origin_kind: "imported" })).toBeNull();
    expect(toCommunityAuthorPost({ id: "p", user_id: null })).toBeNull();
  });
});

describe("이 글 작성자 · 범위판 화면", () => {
  it("게시글 상세 작성자 칸에 「작성자에게 알림」 — 「이 글 작성자」+ 이 글로 연다", () => {
    expect(communityNotifyMemberHref("a b")).toBe("/admin/community/notifications/new?userIds=a%20b");
    expect(communityNotifyPostAuthorHref("p 1")).toBe("/admin/community/notifications/new?postId=p%201");
    const detail = read("components/admin/community/AdminCommunityPostDetailPage.tsx");
    expect(detail).toMatch(/href=\{communityNotifyPostAuthorHref\(id\)\}/);
    expect(detail).toMatch(/data-community-post-author-notify="1"/);
  });

  it("범위판 선택지 = 시안 §4-9 네 가지 + 서비스 구분", async () => {
    const scope = read("components/admin/community/notifications/community-notification-scope.tsx");
    expect(scope).toMatch(/allowedTargets: COMMUNITY_NOTIFICATION_TARGETS/);
    expect(scope).toMatch(/serviceDomain: "community"/);
    expect([...COMMUNITY_SCOPE_CAMPAIGN_TARGETS]).toEqual(["community_members", "community_active", "selected_users"]);
    expect(scope).toMatch(/\[\.\.\.COMMUNITY_SCOPE_CAMPAIGN_TARGETS, "post_author"\]/);
    const compose = read("components/admin/notifications/AdminNotificationCampaignCreatePage.tsx");
    // 「이 글 작성자」 저장 = 회원 지정 · ?postId= 로 미리 고름 · 서버로 글 id
    expect(compose).toMatch(/const sendTargetType = isPostAuthor \? "selected_users" : targetType/);
    expect(compose).toMatch(/searchParams\.get\("postId"\)/);
    expect(compose).toMatch(/author_post_id: authorPost\.postId/);
  });

  it("예전 안내 문구 키(대상 없음·구분 칸 없음)는 지웠다", () => {
    const b = read("lib/i18n/catalog/copy-admin-info-share-scope-b.ts");
    expect(b).not.toMatch(/admin_info_share_scope_notif_target_gap|admin_info_share_scope_notif_sent_gap/);
  });
});
