/**
 * 광고 상세 버튼 판정 표 — 설계 v4 (plan-v4.html §5-1 · §5-2 · §6-3) · 14종(원장 13 + 홈 배너) × 상태 8개.
 * 버튼 순서는 모든 종류가 같고(주 → 수정 → 일시중지/재개 → 무료 연장 → 복사 … 종료 → 삭제), 못 하는 버튼은 흐림 + 이유.
 */
import { describe, expect, it } from "vitest";
import {
  ADS_CONSOLE_KIND_CAPS,
  adsConsoleDeleteEndsFirst,
  ADS_CONSOLE_STATUS_ACTIONS,
  adsConsoleActionAllowed,
  adsConsoleEditAllowed,
  adsConsoleMatrixInputOf,
  isAdsConsoleAwaitingApproval,
  resolveAdsConsoleButtons,
  type AdsConsoleMatrixInput,
} from "@/lib/admin/ads-console/action-matrix";
import {
  ADS_CONSOLE_KINDS,
  ADS_CONSOLE_STATUSES,
  type AdsConsoleAdvertiserClass,
  type AdsConsoleKind,
  type AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";
import { adsConsoleCopyHref, adsConsoleEditHref, parseAdsConsoleCopyFrom } from "@/lib/admin/ads-console/kinds";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";
import { adsV4AMessages } from "@/lib/i18n/catalog/ads-v4-a";

const ID = "00000000-0000-4000-8000-000000000001";

const CLASS_OF: Record<AdsConsoleKind, AdsConsoleAdvertiserClass> = {
  trade_promotion: "member",
  community_promotion: "member",
  feed_member: "member",
  feed_admin: "operator",
  feed_event: "operator",
  delivery_banner: "store",
  delivery_sponsored: "store",
  popup_admin: "operator",
  popup_owner: "store",
  ptr: "operator",
  event_hero: "operator",
  my_banner: "operator",
  intro: "operator",
  home_banner: "operator",
};

const DELETE_KIND_OF: Record<AdsConsoleKind, string> = {
  ...(Object.fromEntries(Object.keys(CLASS_OF).map((k) => [k, k])) as Record<AdsConsoleKind, string>),
  intro: "intro_creative",
  home_banner: "home_banner",
  event_hero: "event_distribution",
};

function input(kind: AdsConsoleKind, status: AdsConsoleStatus, extra?: Partial<AdsConsoleMatrixInput>): AdsConsoleMatrixInput {
  return {
    kind,
    status,
    advertiserClass: CLASS_OF[kind],
    payStatus: "paid",
    deleteKind: DELETE_KIND_OF[kind],
    pausedBy: null,
    editHref: adsConsoleEditHref({ kind, id: ID }),
    copyHref: adsConsoleCopyHref(kind, ID),
    family: kind === "popup_owner" ? "popup_campaign" : null,
    ...extra,
  };
}

const actionsOf = (i: AdsConsoleMatrixInput) => resolveAdsConsoleButtons(i).map((b) => b.action);
const enabledOf = (i: AdsConsoleMatrixInput) => resolveAdsConsoleButtons(i).filter((b) => b.enabled).map((b) => b.action);
const btnOf = (i: AdsConsoleMatrixInput, a: string) => resolveAdsConsoleButtons(i).find((b) => b.action === a);
const hasKey = (key: string) =>
  Boolean(
    ((adsConsole1201Messages.ko as Record<string, string>)[key] || (adsV4AMessages.ko as Record<string, string>)[key]) &&
      ((adsConsole1201Messages.en as Record<string, string>)[key] || (adsV4AMessages.en as Record<string, string>)[key])
  );

describe("버튼 판정 표 — 전 종류 × 전 상태 불변식 (v4)", () => {
  it("목록 대상 14종", () => {
    expect(ADS_CONSOLE_KINDS).toHaveLength(14);
    expect(Object.keys(ADS_CONSOLE_KIND_CAPS).sort()).toEqual([...ADS_CONSOLE_KINDS].sort());
  });

  for (const kind of ADS_CONSOLE_KINDS) {
    for (const status of ADS_CONSOLE_STATUSES) {
      it(`${kind} × ${status}`, () => {
        const buttons = resolveAdsConsoleButtons(input(kind, status));
        const order = ADS_CONSOLE_STATUS_ACTIONS[status];
        const idx = buttons.map((b) => order.indexOf(b.action));
        expect(idx.every((n) => n >= 0)).toBe(true);
        expect([...idx].sort((a, b) => a - b)).toEqual(idx);
        for (const b of buttons) {
          if (!b.enabled) {
            expect(b.reasonKey, b.action).toBeTruthy();
            expect(hasKey(b.reasonKey!), b.reasonKey!).toBe(true);
          } else expect(b.reasonKey).toBeNull();
          if (b.enabled && b.mode === "link") expect(b.href).toBeTruthy();
          if (b.labelKey) expect(hasKey(b.labelKey), b.labelKey).toBe(true);
          // 링크는 같은 상세 `?edit=1` 또는 광고 등록 `?copyFrom=` — 단 운영 팝업 수정은 옛 팝업 상세(#755 전 그대로 · 설계 v3)
          if (b.href) {
            const popupDetail = kind === "popup_admin" && b.action === "edit" && b.href === `/admin/platform-popup/${ID}`;
            expect(b.href.startsWith("/admin/advertising/") || popupDetail, `${kind}/${status}/${b.action} ${b.href}`).toBe(true);
          }
        }
        // 삭제됨 = 되살리기 + (영구 삭제 처리 함수가 있는 홈 배너·인트로 소재만) 영구 삭제 — 설계 v4 5-1
        if (status === "deleted")
          expect(buttons.map((b) => b.action)).toEqual(kind === "home_banner" || kind === "intro" ? ["undelete", "delete"] : ["undelete"]);
        else {
          // 수정 · 일시중지/재개 · 무료 연장 · 종료 · 삭제는 모든 종류·상태에 늘 보인다 (못 하면 흐림)
          const always = ["edit", status === "paused" ? "resume" : "pause", "extend_free", "end", "delete"];
          for (const a of always) {
            if (a === "end" && status === "pending" && !ADS_CONSOLE_KIND_CAPS[kind].approval) continue;
            if (a === "delete" && status === "pending" && !ADS_CONSOLE_KIND_CAPS[kind].approval) continue;
            expect(buttons.some((b) => b.action === a), `${kind}/${status} ${a}`).toBe(true);
          }
        }
        // 운영 광고: 제재 종료 없음 · 무료 연장은 흐림(기간을 직접 고침) · 유료 연장 없음
        if (CLASS_OF[kind] === "operator" && status !== "deleted") {
          expect(buttons.some((b) => b.action === "sanction_end")).toBe(false);
          expect(buttons.some((b) => b.action === "extend_paid")).toBe(false);
          expect(btnOf(input(kind, status), "extend_free")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_extend_operator" });
        }
        // 주 버튼(초록)은 화면에 하나 이하
        expect(buttons.filter((b) => b.tone === "primary").length).toBeLessThanOrEqual(1);
        for (const b of buttons) {
          const r = adsConsoleActionAllowed(input(kind, status), b.action);
          expect(r.ok, `${kind}/${status}/${b.action}`).toBe(b.enabled && b.mode === "api");
        }
      });
    }
  }
});

describe("수정 · 복사 = 새 화면 링크 (설계 v4 §5-1 · 7-3 · 7-4)", () => {
  it("수정 = 모든 종류 같은 상세 화면 `?edit=1` (링크) · 끝난 광고·회원 신청 승인 대기는 흐림", () => {
    for (const kind of ADS_CONSOLE_KINDS) {
      if (kind === "popup_owner" || kind === "feed_event") continue;
      for (const status of ["draft", "scheduled", "live", "paused"] as const) {
        expect(btnOf(input(kind, status), "edit"), `${kind}/${status}`).toMatchObject({
          enabled: true,
          mode: "link",
          href: kind === "popup_admin" ? `/admin/platform-popup/${ID}` : `/admin/advertising/ads/${kind}/${ID}?edit=1`,
        });
      }
      for (const status of ["ended", "rejected"] as const) {
        expect(btnOf(input(kind, status), "edit")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_edit_ended" });
      }
    }
    expect(btnOf(input("feed_member", "pending"), "edit")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_edit_pending" });
    expect(btnOf(input("popup_admin", "pending", { payStatus: "none" }), "edit")).toMatchObject({ enabled: true });
  });

  it("수정 폼이 없는 종류: 매장 유료 팝업 = 수정 요청으로 · 이벤트 피드 배너 = 이벤트 화면 (흐림 · 링크 없음 · 수정 저장 거부)", () => {
    for (const status of ADS_CONSOLE_STATUSES) {
      if (status === "deleted") continue;
      expect(btnOf(input("popup_owner", status), "edit"), status).toMatchObject({
        enabled: false,
        reasonKey: "ads_v4_a_reason_edit_store_popup",
        href: null,
      });
      expect(btnOf(input("feed_event", status), "edit"), status).toMatchObject({
        enabled: false,
        reasonKey: "ads_v4_a_reason_edit_event_screen",
        href: null,
      });
    }
    expect(adsConsoleEditAllowed(input("popup_owner", "live"))).toEqual({ ok: false, reasonKey: "ads_v4_a_reason_edit_store_popup" });
    expect(adsConsoleEditAllowed(input("feed_event", "live"))).toEqual({ ok: false, reasonKey: "ads_v4_a_reason_edit_event_screen" });
    expect(adsV4AMessages.ko.ads_v4_a_reason_edit_store_popup).toBe("매장 광고는 수정 요청으로 고쳐요");
    expect(adsV4AMessages.ko.ads_v4_a_reason_edit_event_screen).toBe("이벤트 화면에서 관리해요");
  });

  it("복사 = 운영 광고 전 종류 · `/admin/advertising/new?copyFrom=<종류>:<id>` · 회원·매장 광고는 없음", () => {
    for (const kind of ADS_CONSOLE_KINDS) {
      const op = btnOf(input(kind, "live", { advertiserClass: "operator" }), "copy");
      if (ADS_CONSOLE_KIND_CAPS[kind].copy === "none") {
        expect(op, kind).toBeUndefined();
        continue;
      }
      expect(op, kind).toMatchObject({ enabled: true, mode: "link", href: `/admin/advertising/new?copyFrom=${kind}:${ID}` });
      expect(parseAdsConsoleCopyFrom(new URL(`http://x${op!.href}`).searchParams.get("copyFrom"))).toEqual({ kind, id: ID });
      expect(btnOf(input(kind, "live", { advertiserClass: "member" }), "copy")).toBeUndefined();
      expect(btnOf(input(kind, "live", { advertiserClass: "store" }), "copy")).toBeUndefined();
    }
    expect(parseAdsConsoleCopyFrom("nope:1")).toBeNull();
    expect(parseAdsConsoleCopyFrom("feed_admin:")).toBeNull();
  });

  it("상위노출 기간 수정(API edit_period) = 수정이 켜진 상위노출만", () => {
    expect(adsConsoleActionAllowed(input("trade_promotion", "live"), "edit_period").ok).toBe(true);
    expect(adsConsoleActionAllowed(input("trade_promotion", "ended"), "edit_period").ok).toBe(false);
    expect(adsConsoleActionAllowed(input("feed_admin", "live"), "edit_period").ok).toBe(false);
    expect(adsConsoleEditAllowed(input("feed_admin", "live")).ok).toBe(true);
    expect(adsConsoleEditAllowed(input("feed_admin", "ended"))).toEqual({ ok: false, reasonKey: "ads_v4_a_reason_edit_ended" });
  });

  it("판정 입력 = 행에서 바로 (수정·복사 주소 포함)", () => {
    const i = adsConsoleMatrixInputOf({
      kind: "my_banner",
      id: ID,
      status: "live",
      advertiserClass: "operator",
      payStatus: "none",
      deleteKind: "my_banner",
      pausedBy: null,
    });
    expect(i.editHref).toBe(`/admin/advertising/ads/my_banner/${ID}?edit=1`);
    expect(i.copyHref).toBe(`/admin/advertising/new?copyFrom=my_banner:${ID}`);
  });
});

describe("일시중지·재개·종료 · 무료 연장 (v4 §5-1)", () => {
  it("인트로 소재·홈 배너·이벤트 배너도 일시중지·종료 = 조치 API (옛 화면 링크 없음)", () => {
    for (const kind of ["intro", "home_banner", "event_hero"] as const) {
      expect(btnOf(input(kind, "live"), "pause")).toMatchObject({ enabled: true, mode: "api" });
      expect(btnOf(input(kind, "live"), "end")).toMatchObject({ enabled: true, mode: "api" });
      expect(btnOf(input(kind, "paused"), "resume")).toMatchObject({ enabled: true, mode: "api", tone: "primary" });
      expect(adsConsoleActionAllowed(input(kind, "live"), "pause").ok).toBe(true);
    }
  });

  it("상태 때문에 못 하면 흐림 + 이유 (빼지 않음)", () => {
    expect(btnOf(input("feed_admin", "draft"), "pause")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_not_started" });
    expect(btnOf(input("feed_admin", "ended"), "pause")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_already_ended" });
    expect(btnOf(input("feed_admin", "ended"), "end")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_already_ended" });
    expect(btnOf(input("feed_member", "pending"), "pause")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_pending_first" });
    expect(btnOf(input("feed_member", "pending"), "end")).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_pending_use_reject" });
  });

  it("글 상태로 멈춘 상위노출은 재개 흐림", () => {
    expect(btnOf(input("trade_promotion", "paused", { pausedBy: "listing_hidden" }), "resume")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_paused_by_listing",
    });
  });

  it("무료 연장 = 돈 낸 광고 전부(상위노출 포함) · 노출 중·예약에서만 · 매장 팝업은 처리 기능 없어 흐림", () => {
    for (const kind of ["trade_promotion", "community_promotion", "feed_member", "delivery_banner", "delivery_sponsored"] as const) {
      expect(btnOf(input(kind, "live"), "extend_free"), kind).toMatchObject({ enabled: true, mode: "api", money: false });
      expect(btnOf(input(kind, "paused"), "extend_free"), kind).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_extend_paused" });
      expect(btnOf(input(kind, "ended"), "extend_free"), kind).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_already_ended" });
    }
    expect(btnOf(input("popup_owner", "live"), "extend_free")).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_extend_unsupported" });
    // 운영 DIPICK 배너(돈 없음)
    expect(btnOf(input("delivery_banner", "live", { advertiserClass: "operator" }), "extend_free")).toMatchObject({
      enabled: false,
      reasonKey: "ads_v4_a_reason_extend_operator",
    });
  });

  it("상세 버튼 순서 (노출 중 회원 광고): 수정 → 일시중지 → 무료 연장 → 유료 연장 → 제재 종료 → 종료 → 삭제", () => {
    expect(actionsOf(input("delivery_banner", "live"))).toEqual([
      "edit",
      "pause",
      "extend_free",
      "extend_paid",
      "sanction_end",
      "end",
      "delete",
    ]);
    expect(actionsOf(input("feed_admin", "live"))).toEqual(["edit", "pause", "extend_free", "copy", "end", "delete"]);
    expect(actionsOf(input("feed_admin", "draft"))).toEqual(["start", "edit", "pause", "extend_free", "copy", "end", "delete"]);
    expect(enabledOf(input("feed_admin", "draft"))).toEqual(["start", "edit", "copy", "delete"]);
  });

  it("승인 대기: 승인(주) · 수정 요청 · 반려 · 종료·삭제 흐림 「먼저 반려」", () => {
    const b = resolveAdsConsoleButtons(input("feed_member", "pending", { payStatus: "held" }));
    expect(b.filter((x) => x.enabled).map((x) => x.action)).toEqual(["approve", "request_changes", "reject"]);
    expect(b.find((x) => x.action === "delete")?.reasonKey).toBe("ads_console_reason_held_reject_first");
    expect(isAdsConsoleAwaitingApproval({ kind: "feed_member", status: "pending" })).toBe(true);
    expect(isAdsConsoleAwaitingApproval({ kind: "trade_promotion", status: "pending" })).toBe(false);
  });

  it("이벤트·인트로·홈 배너 초안의 노출 시작은 수정에서 (흐림 + 이유)", () => {
    for (const kind of ["feed_event", "event_hero", "intro", "home_banner"] as const) {
      expect(btnOf(input(kind, "draft"), "start")).toMatchObject({ enabled: false, reasonKey: "ads_v4_a_reason_start_in_edit" });
    }
    expect(btnOf(input("my_banner", "draft"), "start")).toMatchObject({ enabled: true, tone: "primary" });
  });

  it("돈이 움직이는 종료는 미리보기 · 사유 필수 · 종료 미리보기는 환급 있는 종류만", () => {
    expect(btnOf(input("feed_member", "live"), "end")).toMatchObject({ money: true, reasonRequired: true, tone: "danger" });
    expect(adsConsoleActionAllowed(input("feed_member", "live"), "preview_end").ok).toBe(true);
    expect(adsConsoleActionAllowed(input("feed_admin", "live"), "preview_end").ok).toBe(false);
  });
});

describe("삭제 (v4 §5-1 · 7-5)", () => {
  it("노출 중·예약·일시중지 삭제 = 「종료하고 삭제」 글자 · 켜짐 · 조치 API 허용 — 인트로 소재·홈 배너·매장 팝업 신청 포함", () => {
    for (const kind of ["trade_promotion", "feed_member", "delivery_banner", "popup_admin", "my_banner", "intro", "home_banner"] as const) {
      for (const status of ["live", "scheduled", "paused"] as const) {
        expect(btnOf(input(kind, status), "delete"), `${kind}×${status}`).toMatchObject({
          enabled: true,
          mode: "api",
          tone: "danger",
          labelKey: "ads_v4_a_action_end_and_delete",
        });
        expect(adsConsoleActionAllowed(input(kind, status), "delete").ok).toBe(true);
      }
      expect(btnOf(input(kind, "ended"), "delete")).toMatchObject({ enabled: true, labelKey: null });
    }
    expect(adsConsoleDeleteEndsFirst("live")).toBe(true);
    expect(adsConsoleDeleteEndsFirst("ended")).toBe(false);
  });

  it("돈이 묶여 있으면 「먼저 반려」 흐림 · 조치 API 거부", () => {
    for (const status of ["pending", "live", "ended"] as const) {
      const i = input("feed_member", status, { payStatus: "held" });
      expect(btnOf(i, "delete")).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_held_reject_first" });
      expect(adsConsoleActionAllowed(i, "delete").ok).toBe(false);
    }
  });

  it("매장 팝업 신청(캠페인 전): 결제된 신청 = 흐림(반려 먼저) · 반려·초안 = 켜짐 · 삭제됨 = 되살리기", () => {
    const base = { family: "popup_request", deleteKind: "popup_owner_request" } as const;
    expect(btnOf(input("popup_owner", "rejected", { ...base, payStatus: "paid" }), "delete")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_popup_request_funded",
    });
    expect(btnOf(input("popup_owner", "rejected", { ...base, payStatus: "unpaid" }), "delete")).toMatchObject({ enabled: true });
    expect(btnOf(input("popup_owner", "deleted", { ...base, payStatus: "unpaid" }), "undelete")).toMatchObject({ enabled: true, tone: "primary" });
  });

  it("삭제됨 = 되살리기 + 영구 삭제(홈 배너·인트로 소재만 · 처리 함수가 없는 종류는 되살리기만)", () => {
    for (const kind of ADS_CONSOLE_KINDS) {
      const deleteKind = kind === "home_banner" ? "home_banner" : kind === "intro" ? "intro_creative" : "feed_request";
      expect(actionsOf(input(kind, "deleted", { deleteKind }))).toEqual(
        kind === "home_banner" || kind === "intro" ? ["undelete", "delete"] : ["undelete"]
      );
    }
  });

  it("삭제 종류가 없는 행은 흐림 (이유)", () => {
    expect(btnOf(input("feed_admin", "ended", { deleteKind: null }), "delete")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_no_delete",
    });
  });
});
