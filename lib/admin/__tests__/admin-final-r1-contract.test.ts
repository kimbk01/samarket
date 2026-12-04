/**
 * 어드민 감사 마무리 R1 — 화면·남은 결함 계약 (docs/audit/admin-full-audit-2026-12-03.md §20 「범위 밖(보고)」 · §18 「남긴 것」).
 *
 * 3. 메뉴 `delivery-bottom-nav` 가 이동 주소(`/admin/stores/bottom-nav`)를 가리킴 → 실제 화면 주소
 * 4. UI 표준 화면 목록에 화면 파일 없는 옛 주소가 남음
 * 5. 피드 배너 승인 「자리가 차서 보류」(holdKept) 안내를 보여 주는 화면 없음
 * 6. 9단계에서 지운 route 가 쓰던 lib 함수가 남음
 * 7·8. 광고 용어 검사 기존 위반 · 세 화폐 검사 기존 실패
 * 9. 링크 달린 전역 알림(`AdminStorePointPendingProvider`)이 화면 자체 안내 state 로 남음 → 공용 토스트
 */
import "@/lib/i18n/admin-catalog";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { resolveActiveWorkspace } from "@/lib/admin/admin-workspace-routing";
import { ADMIN_UI_STANDARD_SCREENS } from "@/lib/admin/ui-standard/admin-ui-standard-screens";
import { translate } from "@/lib/i18n/messages";

const ROOT = process.cwd();
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const legacySources = () =>
  new Set((JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string }>).map((r) => r.source));

function runScript(rel: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync(process.execPath, [rel], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

describe("3. 메뉴 delivery-bottom-nav = 실제 화면 주소", () => {
  it("메뉴 leaf(별칭 포함) 주소는 이동 표의 옛 주소가 아니다", () => {
    const sources = legacySources();
    const hits = collectAdminMenuPathEntries(adminMenu, { includeEntryAliases: true })
      .filter((e) => sources.has(e.path.split(/[?#]/)[0]!))
      .map((e) => `${e.key} ${e.path}`);
    expect(hits).toEqual([]);
  });

  it("강조 주소(matchPaths)도 이동 표의 옛 주소가 아니다 — 그 주소에 머무는 화면이 없다(next.config 가 넘김)", () => {
    const sources = legacySources();
    const hits: string[] = [];
    const walk = (items: typeof adminMenu) => {
      for (const it of items) {
        for (const m of it.matchPaths ?? []) if (sources.has(m.split(/[?#]/)[0]!)) hits.push(`${it.key} ${m}`);
        if (it.children?.length) walk(it.children);
      }
    };
    walk(adminMenu);
    expect(hits).toEqual([]);
  });

  it("배달 「하단 메뉴」 중복 메뉴 삭제 — 원래 메뉴(시스템 › 하단 탭) 한 곳 · 별칭 0", () => {
    expect(findAdminMenuByKey(adminMenu, "delivery-bottom-nav")).toBeUndefined();
    const entries = collectAdminMenuPathEntries(adminMenu, { includeEntryAliases: true }).filter(
      (e) => e.path === "/admin/menus/main-bottom-nav"
    );
    expect(entries.map((e) => e.key)).toEqual(["menu-main-bottom-nav"]);
    expect(resolveActiveWorkspace("/admin/menus/main-bottom-nav", "master").id).toBe("system");
  });
});

describe("4. UI 표준 화면 목록 = 화면 파일이 있는 주소만", () => {
  it("목록의 모든 주소에 page.tsx 가 있고, 이동 표 옛 주소는 없다", () => {
    const sources = legacySources();
    const bad: string[] = [];
    for (const [ws, routes] of Object.entries(ADMIN_UI_STANDARD_SCREENS)) {
      for (const r of routes) {
        if (sources.has(r)) bad.push(`${ws} ${r} (이동 표)`);
        else if (!exists(`app${r}/page.tsx`)) bad.push(`${ws} ${r} (화면 없음)`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("5. 피드 배너 승인 「자리가 차서 보류」 안내", () => {
  it("판정 함수: capacity_full + holdKept=true 일 때만 안내 키", async () => {
    const { adsConsoleApproveHoldKeptMessageKey } = await import("@/lib/admin/ads-console/display");
    expect(adsConsoleApproveHoldKeptMessageKey({ ok: false, error: "capacity_full", holdKept: true })).toBe(
      "ads_console_feed_approve_hold_kept"
    );
    expect(adsConsoleApproveHoldKeptMessageKey({ ok: false, error: "capacity_full", holdKept: false })).toBeNull();
    expect(adsConsoleApproveHoldKeptMessageKey({ ok: false, error: "capacity_full" })).toBeNull();
    expect(adsConsoleApproveHoldKeptMessageKey({ ok: false, error: "action_not_allowed", holdKept: true })).toBeNull();
  });

  it("안내 문구 ko·en — 승인 안 됨 · 신청은 승인 대기 · 보류 포인트 그대로", () => {
    const ko = translate("ko", "ads_console_feed_approve_hold_kept" as never);
    const en = translate("en", "ads_console_feed_approve_hold_kept" as never);
    expect(ko).toContain("승인 대기");
    expect(ko).toContain("보류");
    expect(en).toMatch(/pending/i);
    expect(en).toMatch(/points/i);
  });

  it("구조 확인 — 승인 대기 목록·광고 상세가 그 안내를 공용 토스트로 띄운다", () => {
    for (const rel of [
      "components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx",
      "components/admin/ads-console/AdsConsoleDetailPage.tsx",
    ]) {
      const src = read(rel);
      expect(src, rel).toContain("adsConsoleApproveHoldKeptMessageKey(");
      expect(src, rel).toContain("useAdminToast()");
    }
  });

  it("구조 확인 — 승인 응답이 holdKept 를 그대로 넘긴다(공통 조치 → 광고 콘솔 조치)", () => {
    expect(read("lib/admin/advertising-workspace/feed-ad-admin-actions.ts")).toContain("holdKept: true");
    const dispatch = read("lib/admin/ads-console/server/dispatch-ads-console-action.ts");
    expect(dispatch).toMatch(/case "approve":[\s\S]*?return ws\(\{ action \}\);/);
  });
});

/**
 * 6. 9단계에서 지운 route 만 쓰던 lib 함수 — 지운 뒤 시험·문서만 이름을 갖고 있던 것.
 * (파일 통째 = 다른 export 도 쓰는 곳 0)
 */
const STAGE9_ORPHAN_FILES = [
  "lib/platform-popup/admin-direct-complete-create.ts",
  "lib/admin/ads-history/load-ads-history-ledger.ts",
  "lib/admin/ads-history/project-history-timeline.ts",
  "lib/admin/ads-history/historical-amount.ts",
  "lib/admin/ads-history/event-authority-matrix.ts",
  "lib/admin/ads-history/types.ts",
  "lib/admin/ads-commercial/products-control-model.ts",
  "lib/stores/advertising/delivery-ad-business-cash-charge-request.ts",
  "lib/admin-products/admin-posts-management-data.ts",
  "lib/delivery/delivery-bottom-nav-href.ts",
  "lib/delivery/load-delivery-bottom-nav-items-server.ts",
  "lib/delivery/delivery-bottom-nav-builtin.ts",
  "lib/admin-delivery-orders/admin-order-chat-limits.ts",
  // 9단계에서 지운 부품만 쓰던 파일 (마무리 R1 보완)
  "lib/admin/access/require-super-admin-page.ts",
  "lib/admin/ads-commercial/confirm-big-ad-price-change.ts",
  "lib/admin/ads-control-plane/fetch-ads-control-plane.ts",
  "lib/admin/ads-exposure/action-feedback.ts",
  "lib/admin/ads-exposure/ads-status-tab-copy.ts",
  "lib/admin/ads-exposure/operations-primary-cta.ts",
  "lib/admin/advertising-workspace/workspace-summary.ts",
  "lib/admin/advertising-workspace/workspace-url.ts",
  "lib/admin/banners-overview/banner-overview-model.ts",
  "lib/admin/status-labels/r5-platform-status-labels.ts",
  "lib/platform-popup/ptr-reveal-admin-patch.ts",
  "lib/types/store-point.ts",
  "components/stores/advertising/DeliveryAdAdminTodaySummary.tsx",
  "lib/admin-products/admin-trade-overview-counts.ts",
  "lib/admin/ads-exposure/shell-row.ts",
];
const STAGE9_ORPHAN_EXPORTS: Array<[string, string]> = [
  ["lib/platform-popup/platform-popup-owner-routes.ts", "PLATFORM_POPUP_ADMIN_REQUEST_ROUTES"],
  ["lib/admin/admin-public-settings-select.ts", "ADMIN_NOTIFICATION_SETTINGS_SELECT"],
  ["lib/admin-delivery-orders/list-admin-store-order-chats.ts", "listAdminStoreOrderChats"],
  ["lib/platform-popup/admin-campaign-delete-draft.ts", "adminBulkDeletePlatformPopupDraftCampaigns"],
  ["lib/notifications/notification-domains.ts", "NOTIFICATION_DOMAINS"],
  ["lib/stores/admin-store-discovery-control.ts", "ADMIN_STORE_DISCOVERY_ENDING_SOON_MS"],
];

describe("6. 9단계에서 지운 route 가 쓰던 lib 함수 정리", () => {
  it("쓰는 곳 없는 파일이 없다", () => {
    expect(STAGE9_ORPHAN_FILES.filter(exists)).toEqual([]);
  });

  it("쓰는 곳 없는 export 가 없다 (파일 안에서만 쓰는 값은 export 를 뗀다)", () => {
    const left = STAGE9_ORPHAN_EXPORTS.filter(([rel, name]) =>
      new RegExp(`export\\s+(?:async\\s+)?(?:function|const|type)\\s+${name}\\b`).test(read(rel))
    ).map(([rel, name]) => `${rel}::${name}`);
    expect(left).toEqual([]);
  });
});

describe("7·8. 광고 용어 · 세 화폐 검사", () => {
  it("verify-ads-terms 통과 (금지 표기 0건)", () => {
    const r = runScript("scripts/verify-ads-terms.mjs");
    expect(r.ok, r.out).toBe(true);
  });

  it("verify-three-currency-product 통과", () => {
    const r = runScript("scripts/verify-three-currency-product.mjs");
    expect(r.ok, r.out).toBe(true);
  });
});

describe("9. 링크 달린 전역 알림 → 공용 토스트", () => {
  it("전수 래칫 기준선에 localNoticeState 가 없다", () => {
    const baseline = JSON.parse(read("lib/admin/__tests__/admin-ui-standard-baseline.json")) as Record<string, number>;
    expect(Object.keys(baseline).filter((k) => k.endsWith("::localNoticeState"))).toEqual([]);
  });

  it("구조 확인 — 알림 공급자는 화면 자체 토스트를 그리지 않고 공용 토스트(링크 칸)를 쓴다", () => {
    const src = read("components/admin/store-points/AdminStorePointPendingProvider.tsx");
    expect(src).not.toMatch(/useState<AwarenessToast/);
    expect(src).toContain("useAdminToast()");
    expect(src).toMatch(/action:\s*\{\s*label:/);
  });
});
