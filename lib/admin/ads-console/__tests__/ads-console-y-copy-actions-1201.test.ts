/**
 * 광고 어드민 통합 — 구현자 Y (2026-12-01 · 설계 plan.html v3 §4·§5-2):
 * 복사(등록 화면 `?copyFrom=` 원본 값) · 이벤트 배너(상단)·홈 배너 일시중지/재개/종료 · 인트로 종료 ·
 * 수정 요청(저장 표에 상태가 없는 종류 = 반려 + 사유 앞 「수정 요청:」) · Partner 월정액 상품 수정 · 옛 화면 넘김/안내.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  adsConsoleActionAllowed,
  adsConsoleRequestChangesIsReject,
  resolveAdsConsoleButtons,
  type AdsConsoleMatrixInput,
} from "@/lib/admin/ads-console/action-matrix";
import { adsConsoleCopyHref } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleKind, AdsConsoleStatus } from "@/lib/admin/ads-console/types";
import {
  adsCopyName,
  deliveryBannerCopyPrefill,
  feedAdCopyPrefill,
  homeBannerCopy,
  myBannerCopyPrefill,
  parseAdsCopyFrom,
} from "@/lib/admin/ads-console/copy-prefill";
import {
  adsConsoleRequestChangesReason,
  planEventHeroControl,
  planHomeBannerControl,
} from "@/lib/admin/ads-console/operator-banner-plan";
import { approvalMoneyLine, approvalMoneyPreview } from "@/lib/admin/ads-console/money-preview";
import { cashProductRows, productSaveRequest } from "@/lib/admin/ads-console/c2/products-model";
import {
  ADS_CONSOLE_EDITOR_SCREENS,
  ADS_CONSOLE_LEGACY_ROUTES,
  adsConsoleLegacyRedirectHref,
} from "@/lib/admin/ads-console/legacy-redirects";
import { DEFAULT_HOME_LAYOUT, cloneHomeLayout, emptyHomeText, type HomeBannerConfig } from "@/lib/home/home-layout-contract";
import { translate } from "@/lib/i18n/messages";
import type { FeedAdCampaignView } from "@/lib/ads/feed-ad-placement";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const ID = "11111111-1111-4111-8111-111111111111";
const tKo = (k: string, v?: Record<string, string | number>) => translate("ko", k as never, v);
const suffixKo = (n: string) => tKo("ads_console_copy_name_suffix", { name: n });

function input(kind: AdsConsoleKind, status: AdsConsoleStatus, over: Partial<AdsConsoleMatrixInput> = {}): AdsConsoleMatrixInput {
  return {
    kind,
    status,
    advertiserClass: kind === "feed_member" ? "member" : kind === "popup_owner" ? "store" : "operator",
    payStatus: "none",
    deleteKind: null,
    pausedBy: null,
    editHref: "/admin/x",
    copyHref: adsConsoleCopyHref(kind, ID),
    ...over,
  };
}
const btnOf = (i: AdsConsoleMatrixInput, a: string) => resolveAdsConsoleButtons(i).find((b) => b.action === a);

describe("1. 복사 — 설계 v4 §5-1: 운영 광고 전 종류 = 광고 등록 `?copyFrom=<종류>:<id>` (켜진 link)", () => {
  it("운영 피드 배너·DIPICK 배너·내정보 배너·인트로 소재·홈 배너·팝업·당겨서 새로고침·이벤트 배너 = 켜진 link 복사", () => {
    for (const kind of ["feed_admin", "delivery_banner", "my_banner", "intro", "home_banner", "popup_admin", "ptr", "event_hero", "feed_event"] as const) {
      const b = btnOf(input(kind, "ended"), "copy");
      expect(b, kind).toMatchObject({ enabled: true, mode: "link" });
      expect(b?.href, kind).toBe(`/admin/advertising/new?copyFrom=${kind}:${ID}`);
    }
  });
  it("매장 DIPICK 배너·회원 광고는 복사 없음", () => {
    expect(btnOf(input("delivery_banner", "ended", { advertiserClass: "store" }), "copy")).toBeUndefined();
    expect(btnOf(input("feed_member", "ended"), "copy")).toBeUndefined();
  });
  it("링크 복사는 조치 API 로 받지 않는다 (화면 이동)", () => {
    expect(adsConsoleActionAllowed(input("feed_admin", "ended"), "copy")).toEqual({ ok: false, reasonKey: "ads_console_reason_use_editor" });
  });

  it("copyFrom 읽기 · 이름 + 「 복사본」(최대 길이 안)", () => {
    expect(parseAdsCopyFrom(`?copyFrom=${ID}`)).toBe(ID);
    expect(parseAdsCopyFrom("?copyFrom=b-lx3k9")).toBe("b-lx3k9");
    expect(parseAdsCopyFrom("?copyFrom=../x")).toBeNull();
    expect(parseAdsCopyFrom("")).toBeNull();
    expect(suffixKo("봄 세일")).toBe("봄 세일 복사본");
    expect(translate("en", "ads_console_copy_name_suffix" as never, { name: "Spring" })).toBe("Spring copy");
    const long = adsCopyName("가".repeat(30), suffixKo, 30);
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long.endsWith(" 복사본")).toBe(true);
  });

  it("피드 배너: 이름+복사본 · 그림(휴대폰·넓은 화면) · 연결 · 나오는 곳 그대로 · 기간·상태는 넘기지 않음", () => {
    const c: FeedAdCampaignView = {
      id: ID,
      name: "PH필쩐 전당포",
      domain: "community",
      placement: "COMMUNITY_TOPIC",
      targetCategoryId: null,
      targetTopicSlug: "travel",
      status: "active",
      priority: 100,
      startAt: "2026-11-30T14:41:00Z",
      endAt: "2026-12-14T14:41:00Z",
      destinationType: "external_url" as FeedAdCampaignView["destinationType"],
      destinationId: "",
      destinationUrl: "https://example.com",
      slides: [
        { id: "s2", sortOrder: 2, imageUrl: "https://img/2.png", imageUrlWide: "https://img/2w.png", altText: "b", headline: "", description: "", ctaLabel: "", destinationType: null, destinationId: "", destinationUrl: "" },
        { id: "s1", sortOrder: 1, imageUrl: "https://img/1.png", imageUrlWide: "https://img/1w.png", altText: "a", headline: "h", description: "", ctaLabel: "", destinationType: null, destinationId: "", destinationUrl: "" },
      ],
    };
    const p = feedAdCopyPrefill(c, suffixKo);
    expect(p).toMatchObject({
      name: "PH필쩐 전당포 복사본",
      domain: "community",
      surfaceMode: "targeted",
      targetTopicSlug: "travel",
      targetCategoryId: "",
      destinationType: "external_url",
      destinationUrl: "https://example.com",
    });
    expect(p.slides.map((s) => [s.imageUrl, s.imageUrlWide])).toEqual([
      ["https://img/1.png", "https://img/1w.png"],
      ["https://img/2.png", "https://img/2w.png"],
    ]);
    expect(Object.keys(p)).not.toContain("startAt");
    expect(Object.keys(p)).not.toContain("status");
  });

  it("DIPICK 배너: 자리·그림·크기·연결·매장 그대로 · 고객 제목엔 복사본을 붙이지 않음", () => {
    const p = deliveryBannerCopyPrefill({
      campaign: { inventoryKeys: ["STORES_HOME_INLINE_1"], headline: "old", ctaHref: "/stores/x", storeId: "st1", storeName: "가게", storeSlug: "gage", imageUrl: "u0" },
      creative: { assetPath: "path/a.png", headline: "주말 할인", subcopy: "sub", ctaType: "store_detail", sourceWidth: 1200, sourceHeight: 400 },
    });
    expect(p).toEqual({
      inventoryKey: "STORES_HOME_INLINE_1",
      assetPath: "path/a.png",
      sourceWidth: 1200,
      sourceHeight: 400,
      headline: "주말 할인",
      subcopy: "sub",
      ctaHref: "/stores/x",
      destinationStore: { id: "st1", name: "가게", slug: "gage" },
    });
    expect(deliveryBannerCopyPrefill({ campaign: { inventoryKeys: ["UNKNOWN"] }, creative: null }).inventoryKey).toBeNull();
  });

  it("내정보 배너: 제목+복사본 · 기간 비움 · 상태 칸 없음(폼 기본 = 초안)", () => {
    const p = myBannerCopyPrefill(
      { title: "추석 이벤트", description: "d", imageUrl: "i", mobileImageUrl: "m", targetUrl: "/events/1", placement: "mypage_top", priority: 3, adminMemo: null },
      suffixKo
    );
    expect(p).toMatchObject({ title: "추석 이벤트 복사본", startAt: "", endAt: "", targetUrl: "/events/1", imageUrl: "i", mobileImageUrl: "m" });
    expect(Object.keys(p)).not.toContain("status");
  });

  it("홈 배너: 새 id · 숨김 · 기간 비움 · 제목 ko/en 각 언어 복사본", () => {
    const b: HomeBannerConfig = {
      ...cloneHomeLayout(DEFAULT_HOME_LAYOUT).banners[0]!,
      id: "b1",
      title: { ko: "동네 맛집", en: "Local eats" },
      titleMarked: emptyHomeText(),
      visible: true,
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T00:00:00.000Z",
    } as HomeBannerConfig;
    const c = homeBannerCopy(b, "b2", {
      ko: suffixKo,
      en: (n) => translate("en", "ads_console_copy_name_suffix" as never, { name: n }),
    });
    expect(c).toMatchObject({ id: "b2", visible: false, startsAt: "", endsAt: "", title: { ko: "동네 맛집 복사본", en: "Local eats copy" } });
    expect(c.titleMarked).toEqual({ ko: "", en: "" });
    expect(c.imageUrl).toBe(b.imageUrl);
  });

  it("등록 화면들이 copyFrom 을 읽어 기존 읽기 API 로 원본을 채운다 (구조)", () => {
    const pairs: Array<[string, string]> = [
      ["components/admin/ads/AdminFeedAdCreatePage.tsx", "/api/admin/feed-ads/${encodeURIComponent(id)}"],
      // 어드민 감사 9단계 L4: 안 쓰던 AdminDeliveryAdFirstPartyCreateView(옛 DIPICK 배너 만들기 부품) 삭제
      ["components/admin/banners/AdminBannerCreatePage.tsx", "/api/admin/banners/${encodeURIComponent(id)}"],
    ];
    for (const [f, url] of pairs) {
      const src = read(f);
      expect(src, f).toContain("useAdsCopyFrom");
      expect(src, f).toContain(url);
      expect(src, f).toContain("<AdsCopyNotice");
    }
    expect(read("components/admin/launch-intro/LaunchIntroListPanel.tsx")).toContain('mode: "copy"');
    const editor = read("components/admin/launch-intro/LaunchIntroCreativeEditor.tsx");
    expect(editor).toContain("duplicateOf: copyOf.id");
    // 광고 설계 v4 7-19 (2026-12-01): 홈 배너는 광고 콘솔 한 곳에서 편집·복사 — 홈 구성 화면은 보기만 (복사 처리 없음)
    const home = read("components/admin/home/AdminHomeLayoutPage.tsx");
    expect(home).not.toContain("homeBannerCopy(");
    // 플랫폼 감사 v3 §3-9 (2026-12-02): 광고·배너로 가는 링크는 화면 맨 위 안내 하나만 (홈 배너 탭 안 링크 삭제)
    expect(home).not.toContain("/admin/advertising/placements?spot=app_home_banner");
    expect(read("app/admin/menus/home-layout/page.tsx")).toContain('<AdsConsoleEditorNotice screen="home_layout" />');
  });
});

describe("5. 이벤트 배너(상단)·홈 배너 일시중지·재개·종료 · 인트로 종료 = 조치 API", () => {
  it("판정 표: 켜진 API 버튼", () => {
    for (const kind of ["event_hero", "home_banner"] as const) {
      expect(btnOf(input(kind, "live"), "pause"), kind).toMatchObject({ enabled: true, mode: "api" });
      expect(btnOf(input(kind, "live"), "end"), kind).toMatchObject({ enabled: true, mode: "api" });
      expect(btnOf(input(kind, "paused"), "resume"), kind).toMatchObject({ enabled: true, mode: "api" });
      expect(adsConsoleActionAllowed(input(kind, "live"), "pause").ok).toBe(true);
    }
    expect(btnOf(input("intro", "live"), "end")).toMatchObject({ enabled: true, mode: "api" });
    // 옛 인트로 게시본 행은 원장에서 빠졌다(20271201150000) — 인트로 행 = 소재뿐이라 삭제 종류와 상관없이 조치 API
    expect(adsConsoleActionAllowed(input("intro", "live", { deleteKind: "intro_creative" }), "end").ok).toBe(true);
  });

  it("홈 배너 계획: 일시중지 = 숨김 · 재개 = 보임 · 종료 = 끝 시각 지금(예약이면 시작 비움) · 끝난 배너는 거부 · 다른 배너 그대로", () => {
    const now = "2026-12-01T10:00:00.000Z";
    const cfg = cloneHomeLayout(DEFAULT_HOME_LAYOUT);
    const base = cfg.banners[0]!;
    cfg.banners = [
      { ...base, id: "a", visible: true, startsAt: "", endsAt: "" },
      { ...base, id: "b", visible: true, startsAt: "2026-12-05T00:00:00.000Z", endsAt: "2026-12-20T00:00:00.000Z" },
      { ...base, id: "c", visible: true, startsAt: "", endsAt: "2026-11-01T00:00:00.000Z" },
    ];
    const pause = planHomeBannerControl(cfg, "a", "pause", now);
    expect(pause.ok && pause.after.visible).toBe(false);
    expect(pause.ok && pause.config.banners[1]).toEqual(cfg.banners[1]);
    const resume = planHomeBannerControl({ ...cfg, banners: [{ ...cfg.banners[0]!, visible: false }] }, "a", "resume", now);
    expect(resume.ok && resume.after.visible).toBe(true);
    const endB = planHomeBannerControl(cfg, "b", "end", now);
    expect(endB.ok && [endB.after.startsAt, endB.after.endsAt]).toEqual(["", now]);
    expect(planHomeBannerControl(cfg, "c", "pause", now)).toEqual({ ok: false, error: "already_ended" });
    expect(planHomeBannerControl(cfg, "zz", "pause", now)).toEqual({ ok: false, error: "not_found" });
  });

  it("이벤트 배너 계획: 일시중지 = 끄기 · 재개 = 켜기(끝 시각 지났으면 거부) · 종료 = 끄기 + 끝 시각 기록", () => {
    const now = "2026-12-01T10:00:00.000Z";
    expect(planEventHeroControl({ enabled: true, config: { imageUrl: "x" } }, "pause", now)).toEqual({
      ok: true,
      enabled: false,
      config: { imageUrl: "x" },
    });
    expect(planEventHeroControl({ enabled: false, config: {} }, "resume", now)).toMatchObject({ ok: true, enabled: true });
    expect(planEventHeroControl({ enabled: false, config: { endAt: "2026-11-01T00:00:00Z" } }, "resume", now)).toEqual({
      ok: false,
      error: "event_banner_period_ended",
    });
    expect(planEventHeroControl({ enabled: true, config: { imageUrl: "x" } }, "end", now)).toEqual({
      ok: true,
      enabled: false,
      config: { imageUrl: "x", endAt: now },
    });
  });
});

describe("6. 수정 요청 — 피드 배너 회원 신청·운영 팝업·당겨서 새로고침 = 반려 + 사유 앞 「수정 요청:」", () => {
  it("저장 표에 수정 요청 상태가 없다 (근거 원문)", () => {
    expect(read("supabase/migrations/20261024120000_feed_ad_member_requests.sql")).toContain(
      "'pending_review', 'approved', 'rejected', 'cancelled', 'active', 'ended'"
    );
    const popup = read("supabase/migrations/20261202200000_platform_popup_ssot_cut1.sql");
    expect(popup).toMatch(/approval_status IN \(\s*'not_submitted',\s*'pending_review',\s*'approved',\s*'rejected'\s*\)/);
  });

  it("버튼: 켜짐 · 피드 회원 신청은 돈 미리보기(보류 해제) · DIPICK 은 진짜 수정 요청(돈 없음) · 매장 팝업 신청은 그대로 흐림", () => {
    for (const kind of ["feed_member", "popup_admin", "ptr"] as const) {
      expect(adsConsoleRequestChangesIsReject(kind)).toBe(true);
      expect(btnOf(input(kind, "pending"), "request_changes"), kind).toMatchObject({ enabled: true, mode: "api", reasonRequired: true });
      expect(adsConsoleActionAllowed(input(kind, "pending"), "request_changes").ok).toBe(true);
    }
    expect(btnOf(input("feed_member", "pending"), "request_changes")?.money).toBe(true);
    expect(adsConsoleRequestChangesIsReject("delivery_banner")).toBe(false);
    expect(btnOf(input("delivery_banner", "pending", { advertiserClass: "store" }), "request_changes")).toMatchObject({ enabled: true, money: false });
    expect(btnOf(input("popup_owner", "pending"), "request_changes")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_request_changes_unsupported",
    });
  });

  it("사유 = 「수정 요청:」 + 운영자 사유 (ko·en)", () => {
    expect(adsConsoleRequestChangesReason("그림을 바꿔 주세요", "ko")).toBe("수정 요청: 그림을 바꿔 주세요");
    expect(adsConsoleRequestChangesReason("Fix the image", "en")).toBe("Changes requested: Fix the image");
    expect(adsConsoleRequestChangesReason("x".repeat(600), "ko").length).toBe(500);
  });

  it("회원 알림: 수정 요청 = 반려 함수 + 알림 종류 changes_requested (ko·en 문구)", () => {
    const notices = read("lib/ads/feed-ad-notices.ts");
    expect(notices).toContain('title: "feed_ad_notice_changes_requested_title"');
    const reject = read("lib/ads/admin-reject-feed-ad-request.ts");
    expect(reject).toContain('kind: input.noticeKind === "changes_requested" ? "changes_requested" : "rejected"');
    expect(tKo("feed_ad_notice_changes_requested_body", { reason: "수정 요청: x" })).toContain("수정 요청: x");
    expect(translate("en", "feed_ad_notice_changes_requested_title" as never)).not.toBe("feed_ad_notice_changes_requested_title");
  });

  it("돈 미리보기: 수정 요청이 반려면 반려와 같은 돈 줄을 함께 보인다", () => {
    const preview = approvalMoneyPreview({ currency: "point", payAmount: 1500, payStatus: "held" });
    const t = (k: string, v?: Record<string, string | number>) => translate("ko", k as never, v);
    const line = approvalMoneyLine(preview, "request_changes", t as never, "ko", { requestChangesAsReject: true });
    expect(line).toContain(tKo("ads_console_c2_money_request_changes_as_reject"));
    expect(line).toContain(approvalMoneyLine(preview, "reject", t as never, "ko"));
    expect(approvalMoneyLine(preview, "request_changes", t as never, "ko")).toBe(tKo("ads_console_c2_money_request_changes"));
  });
});

describe("9. Partner 월정액 · 옛 화면", () => {
  it("상품·가격 Cash: Partner 행 수정 가능 · 저장 = 기존 writer update_partner (할인율 지금 값 · 끄기 = 새 가입만 막음)", () => {
    const rows = cashProductRows({
      packages: [],
      extension: null,
      partner: { enabled: true, monthlyFeeMinor: 99900, acceptingNewMembers: true, advertisingDiscountPercent: 15 },
      popupPackages: [],
    });
    const p = rows.find((r) => r.source === "partner")!;
    expect(p).toMatchObject({ editable: true, amount: 99900, payTiming: "monthly", active: true });
    expect(productSaveRequest(p, { durationDays: 0, amount: 120000, active: true, reason: "가격 조정" })).toEqual({
      url: "/api/admin/delivery-ads/commercial",
      method: "PATCH",
      body: { op: "update_partner", monthlyFeeMinor: 120000, advertisingDiscountPercent: 15, enabled: true, acceptingNewMembers: true, reason: "가격 조정" },
    });
    expect(productSaveRequest(p, { durationDays: 0, amount: 120000, active: false, reason: "판매 중지" })?.body).toEqual({
      op: "update_partner",
      monthlyFeeMinor: 120000,
      advertisingDiscountPercent: 15,
      acceptingNewMembers: false,
      reason: "판매 중지",
    });
    // 할인율을 모르면 저장하지 않는다 (0 으로 덮어쓰기 방지)
    const unknown = cashProductRows({
      packages: [],
      extension: null,
      partner: { enabled: true, monthlyFeeMinor: 1, acceptingNewMembers: true },
      popupPackages: [],
    }).find((r) => r.source === "partner")!;
    expect(productSaveRequest(unknown, { durationDays: 0, amount: 2, active: true, reason: "x" })).toBeNull();
    const route = read("app/api/admin/delivery-ads/commercial/route.ts");
    expect(route).toContain('case "update_partner"');
    expect(route).toContain("adminUpdateDeliveryAdPartnerConfig");
  });

  it("옛 DIPICK 운영 배너 만들기 주소 → 광고 등록 · DIPICK 배너 (copyFrom 유지)", () => {
    expect(ADS_CONSOLE_LEGACY_ROUTES).toContain("/admin/delivery-ads/first-party/new");
    // 어드민 재감사 v2 §7 (2026-12-04): 2단 이동 없이 광고 등록 화면으로 바로 (옛 /new/<종류> 를 거치지 않음)
    expect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/first-party/new", {})).toBe("/admin/advertising/new?spot=dipick_home_hero");
    expect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/first-party/new", { copyFrom: ID })).toBe(
      `/admin/advertising/new?spot=dipick_home_hero&copyFrom=${encodeURIComponent(`delivery_banner:${ID}`)}`
    );
    expect(read("app/admin/delivery-ads/first-party/new/page.tsx")).toContain("redirect(");
  });

  it("남긴 옛 화면 = 광고 아닌 설정 화면 안내 + 새 화면 링크 · 화면은 그대로 (광고 설계 v4 7-19)", () => {
    const viewOf: Record<string, string> = {
      partner: "AdminDeliveryAdPartnerMembershipsView",
      home_layout: "AdminHomeLayoutPage",
      platform_events: "AdminPlatformEventsListClient",
    };
    for (const [screen, def] of Object.entries(ADS_CONSOLE_EDITOR_SCREENS)) {
      const page = read(`app${def.path}/page.tsx`);
      expect(page, screen).toContain(`<AdsConsoleEditorNotice screen="${screen}" />`);
      expect(page, screen).toContain(viewOf[screen]);
      expect(page, screen).not.toContain("redirect(");
      expect(def.href.startsWith("/admin/advertising/"), screen).toBe(true);
      expect(tKo(def.body), screen).not.toBe(def.body);
    }
    // 같은 값을 두 곳에서 고치던 옛 화면은 넘긴다 (인트로는 이전 앱용 「장면 인트로」 탭만 남김)
    for (const route of ["/admin/delivery-ads/commercial-settings", "/admin/delivery-ads/inventory", "/admin/trade-ad-policies"]) {
      expect(read(`app${route}/page.tsx`), route).toContain(`adsConsoleLegacyRedirectHref("${route}"`);
    }
    expect(read("app/admin/platform-promotion/intro/page.tsx")).toMatch(/tab !== "advanced"\) redirect\(/);
  });
});
