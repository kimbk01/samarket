/**
 * 광고 콘솔 빈칸 (plan.html v3 §5-2 · Owner 승인 2026-12-01)
 * 2) 상위노출 기간 수정·무료 연장 (돈 움직임 없음) · 4) 삭제 안 되던 행(매장 팝업 신청·인트로 게시본·홈 배너) · 7) 피드 상품 연장 최대 일수.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADS_CONSOLE_PERIOD_EDIT_KINDS,
  adsConsoleActionAllowed,
  isAdsConsoleExtraDeleteKind,
  resolveAdsConsoleButtons,
  type AdsConsoleMatrixInput,
} from "@/lib/admin/ads-console/action-matrix";
import { isAdsConsoleApiAction } from "@/lib/admin/ads-console/types";
import {
  adsConsoleLedgerDeleteKind,
  adsConsoleRowFromLedger,
  adsConsoleRowsFromHomeBanners,
} from "@/lib/admin/ads-console/list-model";
import {
  FEED_AD_EXTEND_MAX_DAYS_DEFAULT,
  feedAdExtendMaxDaysOf,
  feedAdRenewWithinMax,
} from "@/lib/admin/ads-console/extend-limits";
import { mapFeedAdProductRow, updateFeedAdProduct } from "@/lib/ads/feed-ad-products";
import { pointProductRows, productSaveRequest } from "@/lib/admin/ads-console/c2/products-model";
import {
  adminAdDeleteErrorMessageKey,
  adminAdDeleteErrorStatus,
} from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";
import { pointsUiMessages } from "@/lib/i18n/catalog/points-ui";
import type { SupabaseClient } from "@supabase/supabase-js";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const ID = "00000000-0000-4000-8000-000000000001";

function input(extra: Partial<AdsConsoleMatrixInput> & Pick<AdsConsoleMatrixInput, "kind" | "status">): AdsConsoleMatrixInput {
  return {
    advertiserClass: "member",
    payStatus: "paid",
    deleteKind: null,
    pausedBy: null,
    editHref: null,
    copyHref: null,
    family: null,
    ...extra,
  };
}

describe("2) 상위노출 기간 수정·무료 연장", () => {
  it.each(["trade_promotion", "community_promotion"] as const)("%s: 수정 = 상세 수정 모드 링크 · 기간 수정 API 허용 · 무료 연장 켜짐 (v4)", (kind) => {
    expect(ADS_CONSOLE_PERIOD_EDIT_KINDS.has(kind)).toBe(true);
    for (const status of ["live", "scheduled"] as const) {
      const bs = resolveAdsConsoleButtons(input({ kind, status, deleteKind: kind, id: ID }));
      const edit = bs.find((b) => b.action === "edit");
      expect(edit).toMatchObject({ enabled: true, mode: "link", href: `/admin/advertising/ads/${kind}/${ID}?edit=1` });
      expect(bs.find((b) => b.action === "extend_free")).toMatchObject({ enabled: true, mode: "api", money: false });
      expect(adsConsoleActionAllowed(input({ kind, status, id: ID }), "edit_period")).toEqual({ ok: true });
      expect(adsConsoleActionAllowed(input({ kind, status }), "extend_free")).toEqual({ ok: true });
    }
    // 일시중지: 수정은 되고 연장은 흐림(재개 뒤)
    expect(adsConsoleActionAllowed(input({ kind, status: "paused", id: ID }), "edit_period")).toEqual({ ok: true });
    expect(adsConsoleActionAllowed(input({ kind, status: "paused" }), "extend_free").ok).toBe(false);
    // 끝난 광고는 기간 수정 없음
    expect(adsConsoleActionAllowed(input({ kind, status: "ended", id: ID }), "edit_period").ok).toBe(false);
  });

  it("다른 종류는 기간 수정 API 를 받지 않는다 (수정 = 상세 수정 모드)", () => {
    const i = input({ kind: "feed_member", status: "live", id: ID });
    expect(resolveAdsConsoleButtons(i).find((b) => b.action === "edit")).toMatchObject({ mode: "link", enabled: true });
    expect(adsConsoleActionAllowed(i, "edit_period")).toEqual({ ok: false, reasonKey: "ads_console_reason_not_allowed_in_status" });
    expect(isAdsConsoleApiAction("edit_period")).toBe(true);
  });

  it("조치 API: 상위노출 무료 연장·기간 수정은 DB 함수로만 (돈 없음 · 사유 필수)", () => {
    const src = read("lib/admin/ads-console/server/dispatch-ads-console-action.ts");
    expect(src).toContain('ctx.sb.rpc("admin_promotion_extend_free"');
    expect(src).toContain('ctx.sb.rpc("admin_promotion_set_end"');
    expect(src).toContain('money: "none"');
  });

  it("화면: 무료 연장·기간 수정 고르기 칸에 「돈 움직임 없음」 · 기간 검사", async () => {
    const { periodEditProblem, periodInputToIso, adsConsoleActionNeedsChoice } = await import(
      "@/components/admin/ads-console/AdsConsoleActionPanel"
    );
    const now = Date.parse("2026-12-01T00:00:00Z");
    const cur = "2026-12-05T00:00:00.000Z";
    const cap = "2027-03-05T00:00:00.000Z";
    expect(periodEditProblem(null, cur, cap, now)).toBe("invalid");
    expect(periodEditProblem("2026-12-04T00:00:00.000Z", cur, cap, now)).toBe("not_later");
    expect(periodEditProblem("2027-03-06T00:00:00.000Z", cur, cap, now)).toBe("over_cap");
    expect(periodEditProblem("2026-12-20T00:00:00.000Z", cur, cap, now)).toBeNull();
    expect(periodInputToIso("not a date")).toBeNull();
    expect(adsConsoleActionNeedsChoice("edit_period", false)).toBe(true);
    const panel = read("components/admin/ads-console/AdsConsoleActionPanel.tsx");
    expect(panel.match(/ads_console_money_none/g)?.length).toBeGreaterThanOrEqual(3);
    expect(adsConsole1201Messages.ko.ads_console_money_none).toBe("돈 움직임 없음");
    expect(adsConsole1201Messages.en.ads_console_money_none).toBeTruthy();
  });
});

describe("4) 삭제 안 되던 행", () => {
  it("매장 팝업 신청(캠페인 전) → 삭제 종류 popup_owner_request · 원장 값이 있으면 그대로", () => {
    expect(adsConsoleLedgerDeleteKind("popup_owner", "popup_request", null)).toBe("popup_owner_request");
    expect(adsConsoleLedgerDeleteKind("popup_owner", "popup", "popup_campaign")).toBe("popup_campaign");
    // 인트로 행 = 소재뿐(옛 게시본은 원장에서 뺌 · 20271201150000) → 소재 삭제
    expect(adsConsoleLedgerDeleteKind("intro", "intro", "intro")).toBe("intro_creative");
    expect(adsConsoleLedgerDeleteKind("intro", "intro", null)).toBe("intro_creative");
    const row = adsConsoleRowFromLedger({
      kind: "popup_owner",
      family: "popup_request",
      source_id: ID,
      status_tab: "rejected",
      delete_kind: null,
      deleted: false,
    });
    expect(row?.deleteKind).toBe("popup_owner_request");
    expect(isAdsConsoleExtraDeleteKind(row?.deleteKind)).toBe(true);
  });

  it("매장 팝업 신청: 반려·초안은 삭제 켜짐 · 결제된 신청은 흐림(먼저 반려) · 삭제됨은 되살리기", () => {
    const base = { kind: "popup_owner" as const, advertiserClass: "store" as const, family: "popup_request", deleteKind: "popup_owner_request" };
    expect(resolveAdsConsoleButtons(input({ ...base, status: "rejected", payStatus: "unpaid" })).find((b) => b.action === "delete")).toMatchObject({
      enabled: true,
    });
    expect(resolveAdsConsoleButtons(input({ ...base, status: "draft", payStatus: "paid" })).find((b) => b.action === "delete")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_popup_request_funded",
    });
    expect(resolveAdsConsoleButtons(input({ ...base, status: "deleted", payStatus: "unpaid" })).find((b) => b.action === "undelete")).toMatchObject({
      enabled: true,
    });
  });

  it("홈 배너 → 삭제 종류 home_banner · 삭제 켜짐", () => {
    const [row] = adsConsoleRowsFromHomeBanners(
      [
        {
          id: "b1",
          visible: true,
          title: { ko: "배너", en: "Banner" },
          imageUrl: "/x.jpg",
          href: "/events",
        } as never,
      ],
      Date.now()
    );
    expect(row.deleteKind).toBe("home_banner");
    const b = resolveAdsConsoleButtons(
      input({ kind: "home_banner", status: row.status, advertiserClass: "operator", deleteKind: row.deleteKind, payStatus: "none" })
    ).find((x) => x.action === "delete");
    expect(b).toMatchObject({ enabled: true, mode: "api" });
  });

  it("삭제 계약: 검토 중 신청 = 409 + 쉬운 문구", () => {
    expect(adminAdDeleteErrorStatus("status_not_deletable")).toBe(409);
    expect(adminAdDeleteErrorMessageKey("status_not_deletable")).toBe("admin_ad_delete_err_status_not_deletable");
    expect(adsConsole1201Messages.ko.admin_ad_delete_err_status_not_deletable).toBeTruthy();
    expect(adsConsole1201Messages.en.admin_ad_delete_err_status_not_deletable).toBeTruthy();
  });

  it("조치 API: 그 밖 삭제 종류는 extra-delete 로 · 홈 배너는 홈 구성 저장(판 번호)으로", () => {
    const d = read("lib/admin/ads-console/server/dispatch-ads-console-action.ts");
    expect(d).toContain("isAdsConsoleExtraDeleteKind(row.deleteKind)");
    const x = read("lib/admin/ads-console/server/extra-delete.ts");
    expect(x).toContain('PUT as homeLayoutPut');
    expect(x).toContain("expectedRevision: current.revision");
    expect(x).toContain('ctx.sb.rpc("admin_ad_delete_extra"');
    expect(x).toContain('ctx.sb.rpc("admin_ad_undelete_extra"');
    expect(x).toContain('requireAdminPermission("business")');
    expect(x).toContain('action: "ad.delete"');
  });
});

describe("4) extra-delete 처리 (모의)", () => {
  const putMock = vi.fn();
  const loadMock = vi.fn();
  const auditMock = vi.fn();
  const gateMock = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    putMock.mockReset();
    loadMock.mockReset();
    auditMock.mockReset();
    gateMock.mockReset();
    vi.doMock("@/app/api/admin/home-layout/route", () => ({ PUT: putMock }));
    vi.doMock("@/lib/home/load-home-layout-server", () => ({ loadHomeLayoutFromStore: loadMock }));
    vi.doMock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: auditMock }));
    vi.doMock("@/lib/admin/require-admin-permission", () => ({ requireAdminPermission: gateMock }));
  });

  const req = () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NextRequest } = require("next/server") as typeof import("next/server");
    return new NextRequest("http://localhost/api/admin/ads-console/action", { method: "POST" });
  };
  const layout = {
    source: "db",
    revision: "2026-12-01T00:00:00Z",
    config: { banners: [{ id: "b1" }, { id: "b2" }], sections: [] },
  };

  // 광고 설계 v4 5-1 (G3): 홈 배너 삭제 = 삭제 표시 → 삭제됨 → 되살리기 / 영구 삭제
  it("홈 배너 미리보기 = 삭제 표시(되살리기 가능) · 저장 없음", async () => {
    loadMock.mockResolvedValue(layout);
    const { handleAdsConsoleExtraDelete } = await import("@/lib/admin/ads-console/server/extra-delete");
    const res = await handleAdsConsoleExtraDelete(req(), {
      sb: {} as SupabaseClient,
      adminUserId: ID,
      kind: "home_banner",
      id: "b1",
      reason: "",
      preview: true,
      undelete: false,
    });
    const j = await res.json();
    expect(j).toMatchObject({ ok: true, preview: true, plan: { mode: "soft", refundAmount: 0, needsFault: false } });
    expect(putMock).not.toHaveBeenCalled();
  });

  it("홈 배너 삭제 = 그 배너에 삭제 표시(숨김 · 맨 뒤)를 읽은 판 번호로 저장 + 감사 1행 · 409 면 멈춤", async () => {
    loadMock.mockResolvedValue(layout);
    putMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { handleAdsConsoleExtraDelete } = await import("@/lib/admin/ads-console/server/extra-delete");
    const ctx = { sb: {} as SupabaseClient, adminUserId: ID, kind: "home_banner" as const, id: "b1", reason: "운영 정리", preview: false, undelete: false };
    const res = await handleAdsConsoleExtraDelete(req(), ctx);
    expect(res.status).toBe(200);
    const sent = JSON.parse(await (putMock.mock.calls[0][0] as Request).text());
    expect(sent.expectedRevision).toBe(layout.revision);
    expect(sent.config.banners.map((b: { id: string; deletedAt?: string; visible?: boolean }) => [b.id, Boolean(b.deletedAt), b.visible ?? null])).toEqual([
      ["b1", true, false],
      ["b2", false, null],
    ]);
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock.mock.calls[0][2]).toMatchObject({ targetType: "ad:home_banner", targetId: "b1", action: "ad.delete" });

    putMock.mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "stale_revision" }), { status: 409 }));
    const res2 = await handleAdsConsoleExtraDelete(req(), ctx);
    expect(res2.status).toBe(409);
    expect((await res2.json()).error).toBe("stale_state");
  });

  it("매장 팝업 신청 = business 키 · DB 함수 결과(결제됨 → payment_held 409)", async () => {
    gateMock.mockResolvedValue({ ok: true, actor: { userId: ID } });
    const rpc = vi.fn().mockResolvedValue({ data: { ok: false, error: "payment_held" }, error: null });
    const { handleAdsConsoleExtraDelete } = await import("@/lib/admin/ads-console/server/extra-delete");
    const res = await handleAdsConsoleExtraDelete(req(), {
      sb: { rpc } as unknown as SupabaseClient,
      adminUserId: ID,
      kind: "popup_owner_request",
      id: ID,
      reason: "중복 신청",
      preview: false,
      undelete: false,
    });
    expect(gateMock).toHaveBeenCalledWith("business");
    expect(rpc).toHaveBeenCalledWith("admin_ad_delete_extra", {
      p_kind: "popup_owner_request",
      p_id: ID,
      p_admin: ID,
      p_reason: "중복 신청",
      p_preview: false,
    });
    expect(res.status).toBe(409);
  });
});

describe("7) 피드 배너 연장 최대 일수 = 상품 값", () => {
  it("상품 행 값 · 없으면 기본 90 · 범위 밖이면 기본", () => {
    expect(FEED_AD_EXTEND_MAX_DAYS_DEFAULT).toBe(90);
    expect(feedAdExtendMaxDaysOf(30)).toBe(30);
    expect(feedAdExtendMaxDaysOf(undefined)).toBe(90);
    expect(feedAdExtendMaxDaysOf(0)).toBe(90);
    expect(feedAdExtendMaxDaysOf(366)).toBe(90);
    const p = mapFeedAdProductRow({ id: "feed_banner_trade_7", domain: "trade", duration_days: 7, point_cost: 1500, extend_max_days: 14 });
    expect(p?.extendMaxDays).toBe(14);
    expect(mapFeedAdProductRow({ id: "x", domain: "trade", duration_days: 7, point_cost: 1 })?.extendMaxDays).toBe(90);
  });

  it("회원 갱신: 지금까지 + 이번 ≤ 최대", () => {
    expect(feedAdRenewWithinMax(0, 7, 14)).toBe(true);
    expect(feedAdRenewWithinMax(7, 7, 14)).toBe(true);
    expect(feedAdRenewWithinMax(14, 7, 14)).toBe(false);
  });

  it("상품 저장: 연장 최대 1~365 만 · 상품·가격 저장 요청에 실린다", async () => {
    const r = await updateFeedAdProduct({} as SupabaseClient, "x", { extendMaxDays: 400 }, "2026-12-01T00:00:00Z");
    expect(r).toEqual({ ok: false, error: "invalid_extend_max_days" });
    const [row] = pointProductRows({
      memberPromotion: [],
      feed: [{ id: "f", domain: "trade", durationDays: 7, pointCost: 1, sortOrder: 0, active: true, updatedAt: "u", communityScope: null, extendMaxDays: 21 }],
    });
    expect(row.extendMaxDays).toBe(21);
    const req = productSaveRequest(row, { durationDays: 7, amount: 1, active: true, reason: "가격 조정", extendMaxDays: 30 });
    expect(req?.body.extendMaxDays).toBe(30);
    expect(productSaveRequest(row, { durationDays: 7, amount: 1, active: true, reason: "가격 조정" })?.body).not.toHaveProperty("extendMaxDays");
  });

  it("PATCH 라우트·관리자 무료 연장·회원 갱신이 상품 값을 쓴다", () => {
    expect(read("app/api/admin/feed-ad-products/route.ts")).toContain("extendMaxDays: body.extendMaxDays");
    const comp = read("lib/ads/admin-compensate-extend-feed-ad-campaign.ts");
    // 무료 연장 = 누적 상한(처음 종료일 + 상품 연장 최대 일수) · 회원 갱신 상한 = DB 갱신 함수 안 (광고 설계 v4 G3)
    expect(comp).toContain("readFeedAdFreeExtendCap");
    expect(comp).not.toContain("FEED_AD_FREE_EXTEND_MAX_DAYS");
    const renew = read("app/api/me/feed-ad-campaigns/[id]/renew/route.ts");
    expect(renew).not.toContain("feedAdRenewWithinMax");
    expect(renew).toContain('"renew_max_exceeded"');
    expect(read("supabase/migrations/20271201180000_ads_v4_atomic_fixes.sql")).toContain("'error', 'renew_max_exceeded'");
    expect(pointsUiMessages.ko.feed_ad_renew_max_exceeded).toBeTruthy();
    expect(pointsUiMessages.en.feed_ad_renew_max_exceeded).toBeTruthy();
  });
});

describe("마이그레이션 20271201140000 (Part 2)", () => {
  const sql = read("supabase/migrations/20271201140000_ads_console_gaps.sql");
  const rb = read("supabase/rollback/20271201140000_ads_console_gaps_rollback.sql");

  it("ASCII 만 · 함수 5개 service_role 만 · 감사 행", () => {
    expect(/[^\x00-\x7F]/.test(sql)).toBe(false);
    for (const fn of [
      "admin_promotion_extend_cap(uuid)",
      "admin_promotion_extend_free(uuid, uuid, integer, text)",
      "admin_promotion_set_end(uuid, uuid, timestamptz, text)",
      "admin_ad_delete_extra(text, uuid, uuid, text, boolean)",
      "admin_ad_undelete_extra(text, uuid, uuid, text)",
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${fn} TO service_role;`);
    }
    expect(sql.match(/INSERT INTO public\.audit_logs/g)?.length).toBe(4);
    expect(sql).toContain("'ad.promotion_extend_free'");
    expect(sql).toContain("'ad.promotion_period_update'");
    expect(sql).toContain("extend_max_days integer NOT NULL DEFAULT 90");
    expect(sql).toContain("CHECK (extend_max_days BETWEEN 1 AND 365)");
    expect(sql).toContain("+ interval '90 days'");
    expect(sql).toContain("p_days < 1 OR p_days > 90");
  });

  it("원장 바꾸기는 이 파일에 없다 — 원장 전체 정의는 20271201150000 이 가진다", () => {
    expect(sql).not.toContain("admin_ads_ledger_rows");
    expect(sql).not.toContain("_ads_console_gaps_replace_once");
    expect(sql).toContain("20271201150000_ads_ledger_v4.sql");
  });

  it("되돌리기: 함수·칸 삭제 · 원장 되돌리기를 먼저 하라는 안내", () => {
    expect(/[^\x00-\x7F]/.test(rb)).toBe(false);
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.admin_promotion_extend_free(uuid, uuid, integer, text);");
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.admin_ad_delete_extra(text, uuid, uuid, text, boolean);");
    expect(rb).toContain("DROP COLUMN IF EXISTS extend_max_days");
    expect(rb).toContain("20271201150000_ads_ledger_v4_rollback.sql");
    expect(rb).not.toContain("_ads_console_gaps_unreplace");
  });
});
