/** 광고 삭제 흐름 (Owner 2026-12-01 「광고 리스트에 삭제 기능이 없다」) — 미리보기·실행 요청 본문 · 확인창 줄 · 목록 행 버튼 */
import { describe, expect, it } from "vitest";
import {
  adsConsoleDeleteBody,
  adsConsoleDeleteFailureKey,
  adsConsoleDeleteConfirmKey,
  adsConsoleDeletePlanEndsFirst,
  adsConsoleDeletePlanOf,
  adsConsoleDeleteSummaryLines,
  adsConsoleRowDeleteButton,
  adsConsoleUndeleteBody,
} from "@/lib/admin/ads-console/delete-flow";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";

const target = { kind: "feed_member" as const, id: "11111111-1111-4111-8111-111111111111" };
const t = (key: string, vars?: Record<string, string | number>) =>
  vars ? `${key}(${Object.entries(vars).map(([a, b]) => `${a}=${b}`).join(",")})` : key;

function row(extra: Partial<AdsConsoleRow> = {}): AdsConsoleRow {
  return {
    kind: "feed_member",
    group: "feed_banner",
    id: target.id,
    status: "live",
    advertiserClass: "member",
    advertiserName: null,
    advertiserId: null,
    domain: "community",
    currency: "point",
    payAmount: 1000,
    payStatus: "paid",
    refundAmount: null,
    title: "ad",
    imageUrl: null,
    destination: null,
    locationKey: null,
    locationTarget: null,
    locationTargetName: null,
    startAt: null,
    endAt: null,
    impressions: null,
    clicks: null,
    pausedBy: null,
    deleteKind: "feed_request",
    linkedRequestId: null,
    linkedCampaignId: null,
    storeId: null,
    isSample: false,
    expired: false,
    ops: null,
    at: null,
    ...extra,
  };
}

describe("삭제 요청 본문", () => {
  it("미리보기 = preview true · 사유 없음 · 고른 귀책만", () => {
    expect(adsConsoleDeleteBody(target, { preview: true, fault: null, lang: "ko" })).toEqual({
      kind: "feed_member",
      id: target.id,
      action: "delete",
      payload: { lang: "ko", preview: true },
    });
    expect(adsConsoleDeleteBody(target, { preview: true, fault: "operator", lang: "en" }).payload).toEqual({
      lang: "en",
      preview: true,
      fault: "operator",
    });
  });

  it("실행 = 사유(앞뒤 공백 제거) · preview 없음 · 귀책 그대로", () => {
    expect(adsConsoleDeleteBody(target, { preview: false, fault: "advertiser", reason: "  중복 광고 ", lang: "ko" }).payload).toEqual({
      lang: "ko",
      reason: "중복 광고",
      fault: "advertiser",
    });
    expect(adsConsoleDeleteBody(target, { preview: false, fault: null, reason: "정리", lang: "ko" }).payload).not.toHaveProperty("preview");
  });

  it("되살리기 = undelete + 사유", () => {
    expect(adsConsoleUndeleteBody(target, " 실수 ", "ko")).toEqual({
      kind: "feed_member",
      id: target.id,
      action: "undelete",
      payload: { reason: "실수", lang: "ko" },
    });
  });
});

describe("미리보기 응답 · 확인창 줄", () => {
  it("ok·preview 응답만 계획으로 읽는다", () => {
    expect(adsConsoleDeletePlanOf({ ok: false })).toBeNull();
    expect(adsConsoleDeletePlanOf({ ok: true, preview: false, plan: {} })).toBeNull();
    expect(
      adsConsoleDeletePlanOf({
        ok: true,
        preview: true,
        plan: { mode: "end_and_soft", refundAmount: 300, paidAmount: 1000, refundUnit: "point", needsFault: true },
      })
    ).toEqual({ mode: "end_and_soft", refundAmount: 300, paidAmount: 1000, refundUnit: "point", needsFault: true, endsFirst: false, purge: false });
    // 완전 삭제 + 노출 중(홈 배너·인트로 소재) = 「종료하고 삭제」 표시
    const hardLive = adsConsoleDeletePlanOf({
      ok: true,
      preview: true,
      plan: { mode: "hard", refundAmount: 0, paidAmount: 0, refundUnit: "none", needsFault: false, endsFirst: true },
    });
    expect(hardLive).toMatchObject({ mode: "hard", endsFirst: true });
    expect(adsConsoleDeletePlanEndsFirst(hardLive!)).toBe(true);
    expect(adsConsoleDeleteConfirmKey(hardLive!)).toBe("ads_v4_a_action_end_and_delete");
    expect(adsConsoleDeleteSummaryLines(hardLive!, null, "free", t, "ko")).toContain("ads_v4_a_delete_hard_live_line");
    expect(adsConsoleDeleteConfirmKey({ ...hardLive!, endsFirst: false })).toBe("ads_console_delete_mode_hard");
  });

  it("종료하고 삭제: 방식 · 설명 · 종료 사유 · 환급 금액(포인트)", () => {
    const lines = adsConsoleDeleteSummaryLines(
      { mode: "end_and_soft", refundAmount: 300, paidAmount: 1000, refundUnit: "point", needsFault: true },
      "operator",
      "point",
      t as never,
      "ko"
    );
    expect(lines[0]).toBe("ads_console_delete_mode_line(mode=ads_console_delete_mode_end_and_soft)");
    expect(lines[1]).toBe("ads_console_delete_mode_end_and_soft_desc");
    expect(lines[2]).toBe("ads_console_end_choose: ads_console_end_reason_operator");
    expect(lines[3]).toMatch(/^ads_console_delete_refund_line\(amount=300/);
  });

  it("환급 0 = 환급 없음 · 삭제 표시는 환급 줄 없음", () => {
    const zero = adsConsoleDeleteSummaryLines(
      { mode: "end_and_soft", refundAmount: 0, paidAmount: 0, refundUnit: "none", needsFault: false },
      null,
      "free",
      t as never,
      "ko"
    );
    expect(zero).toEqual([
      "ads_console_delete_mode_line(mode=ads_console_delete_mode_end_and_soft)",
      "ads_console_delete_mode_end_and_soft_desc",
      "ads_console_delete_refund_none",
    ]);
    const soft = adsConsoleDeleteSummaryLines(
      { mode: "soft", refundAmount: 0, paidAmount: 0, refundUnit: "none", needsFault: false },
      null,
      "point",
      t as never,
      "ko"
    );
    expect(soft).toHaveLength(2);
  });

  it("실패 문구 = 판정 표 이유 키 우선 · 그 밖은 삭제 계약 오류 키", () => {
    expect(adsConsoleDeleteFailureKey({ error: "action_not_allowed", reasonKey: "ads_console_reason_held_reject_first" })).toBe(
      "ads_console_reason_held_reject_first"
    );
    expect(adsConsoleDeleteFailureKey({ error: "popup_paid_running" })).toBe("admin_ad_delete_err_popup_paid_running");
  });

  it("삭제 흐름 문구 키 ko·en 둘 다 있음", () => {
    const keys = [
      "ads_console_delete_mode_line",
      "ads_console_delete_mode_hard",
      "ads_console_delete_mode_soft",
      "ads_console_delete_mode_end_and_soft",
      "ads_console_delete_mode_hard_desc",
      "ads_console_delete_mode_soft_desc",
      "ads_console_delete_mode_end_and_soft_desc",
      "ads_console_delete_refund_line",
      "ads_console_delete_refund_none",
      "ads_console_delete_fault_title",
      "ads_console_delete_fault_hint",
      "ads_console_delete_preview_loading",
      "ads_console_delete_preview_failed",
      "ads_console_delete_next",
      "ads_console_delete_done",
      "ads_console_undelete_done",
      "ads_console_col_actions",
    ];
    for (const key of keys) {
      expect((adsConsole1201Messages.ko as Record<string, string>)[key], key).toBeTruthy();
      expect((adsConsole1201Messages.en as Record<string, string>)[key], key).toBeTruthy();
    }
    expect(adsConsole1201Messages.ko.ads_console_delete_mode_end_and_soft).toBe("종료하고 삭제");
  });
});

describe("목록 행 버튼 = 상세와 같은 판정 표", () => {
  it("노출 중 = 삭제 켜짐 · 보류 중 승인 대기 = 흐림(먼저 반려) · 삭제됨 = 되살리기", () => {
    expect(adsConsoleRowDeleteButton(row())).toMatchObject({ action: "delete", enabled: true });
    expect(adsConsoleRowDeleteButton(row({ status: "pending", payStatus: "held" }))).toMatchObject({
      action: "delete",
      enabled: false,
      reasonKey: "ads_console_reason_held_reject_first",
    });
    expect(adsConsoleRowDeleteButton(row({ status: "deleted" }))).toMatchObject({ action: "undelete", enabled: true });
    // 노출 중 삭제 = 「종료하고 삭제」 (v4)
    expect(adsConsoleRowDeleteButton(row())?.labelKey).toBe("ads_v4_a_action_end_and_delete");
    // 홈 배너 = 홈 구성에서 빼기(완전 삭제) — 삭제 켜짐 (v4 7-5)
    expect(adsConsoleRowDeleteButton(row({ kind: "home_banner", group: "home_banner", deleteKind: "home_banner", advertiserClass: "operator" }))).toMatchObject({
      action: "delete",
      enabled: true,
    });
    expect(adsConsoleRowDeleteButton(row({ deleteKind: null, status: "ended" }))).toMatchObject({
      action: "delete",
      enabled: false,
      reasonKey: "ads_console_reason_no_delete",
    });
  });
});

describe("광고 상세 그림 틀 (종류·나오는 곳별)", () => {
  it("마켓 피드 = 3:1 한 장 · 라운지 피드 = 2:1·3.6:1 · 그 밖 = 기기별", async () => {
    const { adsConsoleCreativeFrames } = await import("@/lib/admin/ads-console/display");
    expect(adsConsoleCreativeFrames({ kind: "feed_member", domain: "trade" })).toEqual(["market"]);
    expect(adsConsoleCreativeFrames({ kind: "feed_admin", domain: "trade" })).toEqual(["market"]);
    expect(adsConsoleCreativeFrames({ kind: "feed_member", domain: "community" })).toEqual(["mobile", "wide"]);
    expect(adsConsoleCreativeFrames({ kind: "popup_admin", domain: "common" })).toEqual(["phone", "tablet", "pc"]);
    expect(adsConsole1201Messages.ko.ads_console_creative_market).toBe("마켓 피드 3:1");
  });
});
