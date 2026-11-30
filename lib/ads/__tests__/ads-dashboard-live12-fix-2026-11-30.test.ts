/**
 * 어드민 대시보드 「광고 12건」 결함 수정 (Owner 「설계안대로 진행」 2026-11-30 · docs/audit/ads-dashboard-live12-fix-design-2026-11-30.md).
 * 동작 시험(고치기 전 실패 재현) + 구조 확인(DB 함수 본문 — 운영 적용 결과는 별도 운영 조회로 확인).
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";
import { adsStatusTabKey } from "@/lib/admin/ads-exposure/ads-status-tab-copy";
import { ADMIN_DASHBOARD_BAND, ADMIN_METRIC_BY_ID } from "@/lib/admin/metrics/registry";
import { feedAdAdminErrorKey } from "@/lib/ads/feed-ad-admin-error-key";
import { isOwnerSellableDeliveryAdPlacement } from "@/lib/stores/advertising/delivery-ad-owner-sellable";
import { parseAdsLedgerRow } from "@/lib/admin/ads-ledger/ad-ledger-presentation";
import { findReusableBlankPopupDraft } from "@/lib/platform-popup/admin-campaign-writer";

const launch = vi.hoisted(() => ({ mode: "recruiting" as string, fail: false }));
vi.mock("@/lib/delivery/launch/delivery-launch-settings.server", () => ({
  readDeliveryLaunchSettings: async () =>
    launch.fail ? { ok: false, error: "boom" } : { ok: true, settings: { mode: launch.mode } },
}));

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("D1·D2·D6 원장 함수 (구조 확인)", () => {
  const sql = read("supabase/migrations/20271130210000_admin_ads_ledger_sample_intro_ended_popup.sql");
  it("D1 샘플 매장 광고는 상태 탭·종류·위치 개수에서 빠지고 행에 is_sample", () => {
    expect(sql).toMatch(/st\.store_kind = 'sample'\)\) AS is_sample/);
    expect(sql).toMatch(/FROM moded WHERE NOT is_sample GROUP BY mode, status_tab/);
    expect(sql).toMatch(/AND NOT s\.is_sample GROUP BY s\.kind/);
    expect(sql).toMatch(/AND NOT b\.is_sample\n\s+GROUP BY b\.location_key/);
    expect(sql).toMatch(/'is_sample', pg\.is_sample/);
    expect(sql).toMatch(/'sample_excluded',/);
  });
  it("D2 인트로 = 앱이 받는 소재 묶음 launch_intro_creatives (정책 꺼짐·기간·상태 규칙)", () => {
    expect(sql).toMatch(/FROM public\.launch_intro_creatives c CROSS JOIN now_ n/);
    expect(sql).toMatch(/s\.value_json -> 'enabled' = 'false'::jsonb\) THEN 'paused'/);
    expect(sql).toMatch(/FROM intro_pool ip/);
  });
  it("D6 종료·보관 팝업은 승인 칸과 상관없이 종료", () => {
    expect(sql).toMatch(/WHEN p\.st IN \('ended', 'archived'\) THEN 'operating'/);
    expect(sql).toMatch(/WHEN p\.st IN \('ended', 'archived'\) THEN 'ended'/);
  });
  it("D1 원장 행 파서가 is_sample 을 읽는다", () => {
    expect(parseAdsLedgerRow({ kind: "delivery_banner", status_tab: "live", is_sample: true })?.isSample).toBe(true);
    expect(parseAdsLedgerRow({ kind: "delivery_banner", status_tab: "live" })?.isSample).toBe(false);
  });
});

describe("D3·D4 광고 상태 이름 단일 정의", () => {
  it("D3 대시보드 광고 칸 이름 = 주 지표(노출 중) 이름 — 「광고」 한 단어가 아니다", () => {
    const band = ADMIN_DASHBOARD_BAND.find((b) => b.id === "ads")!;
    expect(band.labelKo).toBe(translate("ko", "admin_dash_ads_live"));
    expect(band.labelKo).not.toBe("광고");
    expect(band.labelKo).toBe(ADMIN_METRIC_BY_ID.get("ads.live")!.labelKo);
  });
  it("D4 대시보드 지표 짧은 이름 = 광고 화면 상태 탭 이름 (ko·en)", () => {
    for (const [metric, tab] of [["ads.live", "live"], ["ads.pending", "pending"]] as const) {
      const m = ADMIN_METRIC_BY_ID.get(metric)!;
      expect(m.shortKo).toBe(translate("ko", adsStatusTabKey(tab)));
      expect(m.shortEn).toBe(translate("en", adsStatusTabKey(tab)));
    }
    expect(ADMIN_METRIC_BY_ID.get("ads.incomplete")!.labelKo).toContain(translate("ko", adsStatusTabKey("incomplete")));
  });
  it("D4 미완성은 「보류」·「비노출」·「불완전/임시」가 아니라 한 이름 · 상위노출 정지만 「제재 중」", () => {
    expect(translate("ko", adsStatusTabKey("incomplete"))).toBe("미완성");
    expect(translate("ko", "admin_ads_incomplete")).toBe("미완성");
    expect(translate("ko", adsStatusTabKey("paused", "boosts"))).toBe("제재 중");
    expect(translate("ko", adsStatusTabKey("paused"))).toBe("일시중지");
  });
  it("D4 광고 화면은 상태 탭 이름을 화면 안 {ko,en} 표로 두지 않는다 (구조 확인)", () => {
    const src = read("components/admin/ads/AdminAdvertisingWorkspace.tsx");
    expect(src).not.toMatch(/ko: "현재 노출"|ko: "확인중"|ko: "보류"|ko: "비노출"/);
    expect(src).toMatch(/label: t\(adsStatusTabKey\(id, mode\)\)/);
  });
  it("D5 「홈 배너 자리」 카드는 누르면 광고 위치 관리로 간다 (구조 확인)", () => {
    const src = read("components/admin/ads/AdminAdvertisingWorkspace.tsx");
    expect(src).toMatch(/key === "hero"\) \{\n\s+router\.push\("\/admin\/advertising\/placements"\)/);
  });
});

type Q = { table: string; filters: Array<[string, unknown]> };
function fakeSb(tables: Record<string, Array<Record<string, unknown>>>) {
  const calls: Q[] = [];
  const from = (table: string) => {
    const q: Q = { table, filters: [] };
    calls.push(q);
    const rows = () =>
      (tables[table] ?? []).filter((r) =>
        q.filters.every(([op, v]) => {
          const [kind, col] = op.split(":");
          if (kind === "eq") return r[col] === v;
          if (kind === "neq") return r[col] !== v;
          if (kind === "is") return (r[col] ?? null) === v;
          if (kind === "in") return (v as unknown[]).includes(r[col]);
          return true;
        })
      );
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (q.filters.push([`eq:${c}`, v]), b),
      neq: (c: string, v: unknown) => (q.filters.push([`neq:${c}`, v]), b),
      is: (c: string, v: unknown) => (q.filters.push([`is:${c}`, v]), b),
      in: (c: string, v: unknown[]) => (q.filters.push([`in:${c}`, v]), b),
      order: () => b,
      limit: () => b,
      then: (res: (x: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
    };
    return b;
  };
  return { sb: { from } as never, calls };
}

describe("D7 빈 「새 팝업」 초안 다시 쓰기", () => {
  const base = {
    created_by: "a1",
    status: "draft",
    approval_status: "not_submitted",
    start_at: null,
    end_at: null,
    deleted_at: null,
    owner_store_id: null,
    owner_request_id: null,
    presentation_type: "center_modal",
    name: "새 팝업 캠페인",
    created_at: "2026-11-30T10:00:00.000Z",
    updated_at: "2026-11-30T10:00:00.000Z",
  };
  it("같은 관리자의 손대지 않은 빈 초안이 있으면 그 id (새로 만들지 않음)", async () => {
    const { sb } = fakeSb({ platform_popup_campaigns: [{ id: "p1", ...base }] });
    expect(await findReusableBlankPopupDraft(sb, "a1", ["새 팝업 캠페인", "New popup campaign"])).toBe("p1");
  });
  it("소재가 있거나 노출 기록이 있거나 이름을 바꾼 초안·다른 관리자 초안은 다시 쓰지 않는다", async () => {
    const { sb } = fakeSb({
      platform_popup_campaigns: [
        { id: "withCreative", ...base },
        { id: "withEvent", ...base },
        { id: "renamed", ...base, name: "여름 이벤트" },
        { id: "other", ...base, created_by: "a2" },
        { id: "ptr", ...base, presentation_type: "ptr_reveal" },
        // 이름은 그대로 두고 위치·우선순위만 저장한 초안 (updated_at 이 바뀜) — 작업 중이라 다시 쓰지 않는다
        { id: "savedSettings", ...base, updated_at: "2026-11-30T10:05:00.000Z" },
      ],
      platform_popup_creatives: [{ campaign_id: "withCreative" }],
      platform_popup_campaign_events: [{ campaign_id: "withEvent" }],
    });
    expect(await findReusableBlankPopupDraft(sb, "a1", ["새 팝업 캠페인"])).toBeNull();
  });
  it("목록 「새 팝업」이 reuseBlankDraft 를 보낸다 (구조 확인)", () => {
    expect(read("components/admin/platform-popup/AdminPlatformPopupListPage.tsx")).toMatch(/reuseBlankDraft: true/);
  });
});

describe("D8 매장 모집 모드면 홈 광고 자리를 팔지 않는다", () => {
  beforeEach(() => {
    launch.mode = "recruiting";
    launch.fail = false;
  });
  const on = { homeFeedSellable: true, categoryFeedSellable: true, homeHeroSellable: true };
  it("홈 상단 배너는 homeHeroSellable=false 면 판매 목록에서 빠진다 · 업종 상단은 그대로", () => {
    const hero = { productKind: "banner" as const, inventoryKey: "STORES_HOME_HERO", sellable: true };
    expect(isOwnerSellableDeliveryAdPlacement(hero, "banner", on)).toBe(true);
    expect(isOwnerSellableDeliveryAdPlacement(hero, "banner", { ...on, homeHeroSellable: false })).toBe(false);
  });
  it("모집 모드 → 홈 상단·홈 홍보 판매 안 함 · 제출은 home_ads_disabled · 조회 실패는 capacity_check_failed", async () => {
    const gate = await import("@/lib/stores/advertising/delivery-ad-home-feed-sell-gate");
    expect(await gate.evaluateStoresHomeHeroSellable({} as never)).toBe(false);
    expect(await gate.evaluateStoresHomeFeedSellable({} as never)).toBe(false);
    expect(await gate.assertHomeHeroSellableByPolicy({} as never)).toEqual({ ok: false, error: "home_ads_disabled" });
    launch.mode = "open";
    expect(await gate.evaluateStoresHomeHeroSellable({} as never)).toBe(true);
    launch.fail = true;
    expect(await gate.assertHomeHeroSellableByPolicy({} as never)).toEqual({ ok: false, error: "capacity_check_failed" });
  });
  it("사장님 제출 경로가 홈 상단 판정을 돈 기록 전에 부른다 (구조 확인)", () => {
    const src = read("app/api/me/stores/[storeId]/delivery-ads/[campaignId]/actions/route.ts");
    // 배너 제출 가지에서 요금 기록(attachOwnerPaidCommercialSnapshotOnSubmit) 보다 먼저
    const i = src.indexOf("const heroGate = await assertHomeHeroSellableByPolicy(sb)");
    const j = src.indexOf('productKind: "banner",');
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(j);
  });
});

describe("D9 관리자 피드 배너 오류 = 코드 → 표시 언어 문구", () => {
  it("영어 관리자에게 한국어가 나오지 않는다", () => {
    for (const code of ["capacity_full", "destination_required", "invalid_period", "unknown_code_x"]) {
      const en = translate("en", feedAdAdminErrorKey(code));
      expect(en).not.toMatch(/[가-힣]/);
      expect(translate("ko", feedAdAdminErrorKey(code))).toMatch(/[가-힣]/);
    }
  });
  it("관리자 피드 배너 API 는 한국어 문장을 응답에 싣지 않는다 (구조 확인)", () => {
    for (const p of ["app/api/admin/feed-ads/route.ts", "app/api/admin/feed-ads/[campaignId]/route.ts"]) {
      expect(read(p)).not.toMatch(/feedAdErrorMessageKo/);
    }
  });
});

describe("남은 결함 보완 (2026-11-30)", () => {
  it("피드 배너 정지·재개 실패는 이유를 보인다 (예전: 「처리하지 못했습니다」만)", async () => {
    const { FEED_AD_ADMIN_LIFECYCLE_ERROR_CODES } = await import("@/lib/ads/feed-ad-admin-error-key");
    for (const code of ["not_active", "not_paused", "public_reason_too_long", "already_ended"]) {
      expect(FEED_AD_ADMIN_LIFECYCLE_ERROR_CODES.has(code)).toBe(true);
      expect(translate("ko", feedAdAdminErrorKey(code))).not.toBe(translate("ko", "admin_feed_err_generic"));
      expect(translate("en", feedAdAdminErrorKey(code))).not.toMatch(/[가-힣]/);
    }
    expect(read("components/admin/ads/AdminAdvertisingWorkspace.tsx")).toMatch(
      // 피드 배너일 때만 — 매장 홍보·커뮤니티 홍보는 같은 코드라도 「배너」 문구가 아니다
      /fam === "feed_banner" && j\.error && FEED_AD_ADMIN_LIFECYCLE_ERROR_CODES\.has\(j\.error\)\n\s+\? t\(feedAdAdminErrorKey\(j\.error\)\)/
    );
  });
  it("승인 중 자리를 놓치면 「신청은 검토 중·포인트 그대로」 안내 (FB-P09 복구 · 구조 확인)", () => {
    expect(read("lib/admin/advertising-workspace/feed-ad-admin-actions.ts")).toMatch(/holdKept: true \} : \{\}/);
    expect(read("components/admin/ads/AdminAdvertisingWorkspace.tsx")).toMatch(
      /j\.error === "capacity_full" && j\.holdKept === true\n\s+\? t\("admin_feed_err_capacity_hold_kept"\)/
    );
    expect(translate("en", "admin_feed_err_capacity_hold_kept")).not.toMatch(/[가-힣]/);
  });
  it("피드 배너 서버 코드에 한국어 오류 문장이 없다 · 관리자 배너 API 가 DB 원문을 싣지 않는다 (구조 확인)", () => {
    for (const p of [
      "lib/ads/feed-ad-error-copy.ts",
      "lib/ads/admin-feed-ad-lifecycle.ts",
      "lib/ads/approve-feed-ad-request.ts",
    ]) {
      expect(read(p)).not.toMatch(/MESSAGE_KO|ErrorMessageKo|LIFECYCLE_KO/);
    }
    const list = read("app/api/admin/feed-ads/route.ts");
    expect(list).not.toMatch(/error: error\.message|error: cErr\.message|e instanceof Error \? e\.message : "failed"/);
    expect(read("app/api/admin/feed-ads/upload/route.ts")).not.toMatch(/error: upErr\.message/);
    expect(read("app/api/admin/feed-ads/upload/route.ts")).not.toMatch(/feedAdUploadRejectMessage\("[a-z_]+"\)|feedAdUploadRejectMessage\(geom\.error\)/);
  });
  it("요금 안내는 배달 모집 설정을 한 번만 읽는다", async () => {
    launch.mode = "open";
    const gate = await import("@/lib/stores/advertising/delivery-ad-home-feed-sell-gate");
    expect(await gate.evaluateStoresHomeHeroSellable({} as never, { notRecruiting: false })).toBe(false);
    expect(await gate.evaluateStoresHomeFeedSellable({} as never, { notRecruiting: false })).toBe(false);
    expect(read("lib/ads/ad-pricing-guide.ts").match(/evaluateDeliveryHomeNotRecruiting\(sb\)/g)?.length).toBe(1);
  });
  it("회원 배너 신청 상세는 오류 코드 원문을 보이지 않는다 (구조 확인)", () => {
    const src = read("components/admin/ads/AdminFeedAdRequestDetail.tsx");
    expect(src).not.toMatch(/\{err \|\| "not_found"\}/);
    expect(src).toMatch(/adminOperatorErrorMessage\(err \|\| "not_found", ko\)/);
  });
});
