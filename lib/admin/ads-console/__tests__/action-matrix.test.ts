/**
 * 광고 상세 버튼 판정 표 (설계 plan.html v3 §5-1 · §5-2) — 15종(원장 13 + 홈 배너, 옛 게시글 고정은 목록 밖) × 상태 8개.
 */
import { describe, expect, it } from "vitest";
import {
  ADS_CONSOLE_KIND_CAPS,
  adsConsoleDeleteEndsFirst,
  ADS_CONSOLE_STATUS_ACTIONS,
  adsConsoleActionAllowed,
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
import { adsConsoleCopyHref, adsConsoleEditHref } from "@/lib/admin/ads-console/kinds";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";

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

function input(kind: AdsConsoleKind, status: AdsConsoleStatus, extra?: Partial<AdsConsoleMatrixInput>): AdsConsoleMatrixInput {
  const id = "00000000-0000-4000-8000-000000000001";
  return {
    kind,
    status,
    advertiserClass: CLASS_OF[kind],
    payStatus: "paid",
    deleteKind: kind === "home_banner" || kind === "intro" ? null : kind,
    pausedBy: null,
    editHref: adsConsoleEditHref({ kind, id, advertiserId: id }),
    copyHref: adsConsoleCopyHref(kind, id),
    family: kind === "popup_owner" ? "popup_campaign" : null,
    ...extra,
  };
}

const actionsOf = (i: AdsConsoleMatrixInput) => resolveAdsConsoleButtons(i).map((b) => b.action);
const enabledOf = (i: AdsConsoleMatrixInput) => resolveAdsConsoleButtons(i).filter((b) => b.enabled).map((b) => b.action);

describe("버튼 판정 표 — 전 종류 × 전 상태 불변식", () => {
  it("광고 15종 중 목록 대상 14종 (옛 게시글 상단 고정 제외)", () => {
    expect(ADS_CONSOLE_KINDS).toHaveLength(14);
    expect(Object.keys(ADS_CONSOLE_KIND_CAPS).sort()).toEqual([...ADS_CONSOLE_KINDS].sort());
  });

  for (const kind of ADS_CONSOLE_KINDS) {
    for (const status of ADS_CONSOLE_STATUSES) {
      it(`${kind} × ${status}`, () => {
        const buttons = resolveAdsConsoleButtons(input(kind, status));
        // 5-1: 상태 표에 없는 버튼은 나오지 않는다 · 순서도 표 순서
        const allowed = ADS_CONSOLE_STATUS_ACTIONS[status];
        const idx = buttons.map((b) => allowed.indexOf(b.action));
        expect(idx.every((n) => n >= 0)).toBe(true);
        expect([...idx].sort((a, b) => a - b)).toEqual(idx);
        for (const b of buttons) {
          // 흐린 버튼은 이유 키가 있고 그 키는 카탈로그에 ko·en 둘 다 있다
          if (!b.enabled) {
            expect(b.reasonKey, `${b.action}`).toBeTruthy();
            expect((adsConsole1201Messages.ko as Record<string, string>)[b.reasonKey!], b.reasonKey!).toBeTruthy();
            expect((adsConsole1201Messages.en as Record<string, string>)[b.reasonKey!], b.reasonKey!).toBeTruthy();
          } else {
            expect(b.reasonKey).toBeNull();
          }
          if (b.enabled && b.mode === "link") expect(b.href).toBeTruthy();
          // 버튼 문구 키 존재
          expect((adsConsole1201Messages.ko as Record<string, string>)[`ads_console_action_${b.action}`]).toBeTruthy();
        }
        // 삭제됨 = 되살리기만
        if (status === "deleted") expect(buttons.map((b) => b.action)).toEqual(["undelete"]);
        // 운영 광고는 제재 종료·연장 없음
        if (CLASS_OF[kind] === "operator") {
          expect(buttons.some((b) => b.action === "sanction_end")).toBe(false);
          expect(buttons.some((b) => b.action === "extend_free" || b.action === "extend_paid")).toBe(false);
        }
        // API 판정은 표와 같다
        for (const b of buttons) {
          const r = adsConsoleActionAllowed(input(kind, status), b.action);
          expect(r.ok, `${kind}/${status}/${b.action}`).toBe(b.enabled && b.mode === "api");
        }
      });
    }
  }
});

describe("5-1 상태별 버튼 · 5-2 종류별 칸", () => {
  it("피드 배너 회원 신청 · 승인 대기 (시안 8-3): 승인·반려 켜짐 · 수정 요청·종료·삭제 흐림(이유)", () => {
    const b = resolveAdsConsoleButtons(input("feed_member", "pending", { payStatus: "held" }));
    expect(b.map((x) => [x.action, x.enabled])).toEqual([
      ["approve", true],
      ["reject", true],
      ["request_changes", false],
      ["end", false],
      ["delete", false],
    ]);
    expect(b.find((x) => x.action === "delete")?.reasonKey).toBe("ads_console_reason_held_reject_first");
    expect(b.find((x) => x.action === "end")?.reasonKey).toBe("ads_console_reason_pending_use_reject");
  });

  it("상위노출 노출 중: 수정 흐림(편집 화면 없음) · 일시중지·종료·제재 종료 · 무료 연장 흐림 · 유료 연장 = 회원 재구매", () => {
    const b = resolveAdsConsoleButtons(input("trade_promotion", "live"));
    expect(b.map((x) => [x.action, x.enabled, x.reasonKey])).toEqual([
      ["edit", false, "ads_console_reason_no_editor"],
      ["pause", true, null],
      ["end", true, null],
      ["sanction_end", true, null],
      ["extend_free", false, "ads_console_reason_extend_unsupported"],
      ["extend_paid", false, "ads_console_reason_extend_paid_by_advertiser"],
      ["delete", true, null],
    ]);
  });

  it("상위노출 승인 대기 — 승인 없는 종류는 버튼 없음", () => {
    expect(actionsOf(input("community_promotion", "pending"))).toEqual([]);
  });

  it("글 상태로 멈춘 상위노출은 재개 흐림", () => {
    const b = resolveAdsConsoleButtons(input("trade_promotion", "paused", { pausedBy: "listing_hidden" }));
    expect(b.find((x) => x.action === "resume")).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_paused_by_listing" });
  });

  it("피드 배너 운영: 초안 → 노출 시작 · 연장 없음 · 복사 = 등록 화면이 원본을 못 채워 흐림 + 이유 (빈 등록 화면 = 가짜 복사)", () => {
    expect(enabledOf(input("feed_admin", "draft"))).toEqual(["edit", "start", "delete"]);
    expect(actionsOf(input("feed_admin", "live"))).toEqual(["edit", "pause", "end", "copy", "delete"]);
    const copy = resolveAdsConsoleButtons(input("feed_admin", "ended")).find((x) => x.action === "copy");
    expect(copy).toMatchObject({ enabled: false, mode: "link", reasonKey: "ads_console_reason_copy_unsupported" });
  });

  it("등록 화면 복사(link)는 모든 종류에서 흐림 — 켜진 복사는 기존 복사 API(팝업·당겨서 새로고침)만", () => {
    for (const kind of ADS_CONSOLE_KINDS) {
      for (const status of ADS_CONSOLE_STATUSES) {
        const copy = resolveAdsConsoleButtons(input(kind, status)).find((x) => x.action === "copy");
        if (copy?.enabled) expect(copy.mode, `${kind}×${status}`).toBe("api");
      }
    }
  });

  it("DIPICK 배너 매장: 승인·반려·수정 요청 · 무료/유료 연장 API · 복사 없음(매장) · 운영 DIPICK 배너는 복사 있음", () => {
    expect(enabledOf(input("delivery_banner", "pending"))).toEqual(["approve", "reject", "request_changes"]);
    expect(enabledOf(input("delivery_banner", "live"))).toEqual(["edit", "pause", "end", "sanction_end", "extend_free", "extend_paid", "delete"]);
    expect(actionsOf(input("delivery_banner", "live", { advertiserClass: "operator" }))).toEqual(["edit", "pause", "end", "copy", "delete"]);
  });

  it("DIPICK 매장 홍보: 복사 없음", () => {
    expect(actionsOf(input("delivery_sponsored", "ended"))).toEqual(["delete"]);
  });

  it("팝업 운영·당겨서 새로고침: 초안 → 노출 시작 · 복사 = 기존 복사 API", () => {
    for (const kind of ["popup_admin", "ptr"] as const) {
      expect(enabledOf(input(kind, "draft"))).toEqual(["edit", "start", "delete"]);
      const copy = resolveAdsConsoleButtons(input(kind, "live")).find((x) => x.action === "copy");
      expect(copy).toMatchObject({ enabled: true, mode: "api" });
    }
  });

  it("팝업 운영·당겨서 새로고침 검토 요청(승인 대기): 승인·반려 켜짐 · 수정 요청 흐림(이유) · 조치 API 허용 (설계 5-2 승인 ○)", () => {
    for (const kind of ["popup_admin", "ptr"] as const) {
      const b = resolveAdsConsoleButtons(input(kind, "pending", { payStatus: "none" }));
      expect(b.map((x) => [x.action, x.enabled])).toEqual([
        ["approve", true],
        ["reject", true],
        ["request_changes", false],
        ["end", false],
        ["delete", false],
      ]);
      expect(b.find((x) => x.action === "request_changes")?.reasonKey).toBe("ads_console_reason_request_changes_unsupported");
      expect(adsConsoleActionAllowed(input(kind, "pending"), "approve").ok).toBe(true);
      expect(adsConsoleActionAllowed(input(kind, "pending"), "reject").ok).toBe(true);
      expect(adsConsoleActionAllowed(input(kind, "pending"), "request_changes").ok).toBe(false);
      expect(isAdsConsoleAwaitingApproval({ kind, status: "pending" })).toBe(true);
    }
  });

  it("승인 대기 판정 = 승인 받는 종류 × 승인 대기 상태만", () => {
    expect(isAdsConsoleAwaitingApproval({ kind: "feed_member", status: "pending" })).toBe(true);
    expect(isAdsConsoleAwaitingApproval({ kind: "trade_promotion", status: "pending" })).toBe(false);
    expect(isAdsConsoleAwaitingApproval({ kind: "feed_member", status: "live" })).toBe(false);
  });

  it("팝업 매장 신청: 승인·반려 · 수정 요청 흐림(숨기지 않음 + 이유) · 제재 종료 있음 · 종료 = 환급 사유 선택", () => {
    const pending = resolveAdsConsoleButtons(input("popup_owner", "pending"));
    expect(pending.map((b) => b.action)).toEqual(["approve", "reject", "request_changes", "end", "delete"]);
    expect(pending.find((b) => b.action === "request_changes")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_request_changes_unsupported",
    });
    expect(actionsOf(input("popup_owner", "live"))).toContain("sanction_end");
    expect(ADS_CONSOLE_KIND_CAPS.popup_owner.endRefund).toBe(true);
  });

  it("이벤트 배너(상단)·홈 배너: 일시중지·종료는 편집 화면에서 (흐림 + 이유)", () => {
    for (const kind of ["event_hero", "home_banner"] as const) {
      const b = resolveAdsConsoleButtons(input(kind, "live"));
      expect(b.find((x) => x.action === "pause")).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_use_editor" });
      expect(b.find((x) => x.action === "edit")).toMatchObject({ enabled: true, mode: "link" });
    }
  });

  it("인트로: 소재 행 일시중지·재개 API · 게시본 행(삭제 종류 intro)은 인트로 화면 · 종료·삭제는 인트로 화면", () => {
    expect(enabledOf(input("intro", "live"))).toEqual(["edit", "pause"]);
    const pub = resolveAdsConsoleButtons(input("intro", "live", { deleteKind: "intro" })).find((x) => x.action === "pause");
    expect(pub).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_use_editor" });
    expect(adsConsoleActionAllowed(input("intro", "live", { deleteKind: "intro" }), "pause").ok).toBe(false);
    expect(resolveAdsConsoleButtons(input("intro", "ended")).find((x) => x.action === "delete")?.enabled).toBe(false);
  });

  it("내정보 배너: 초안 → 노출 시작 · 일시중지·재개·종료 API", () => {
    expect(enabledOf(input("my_banner", "draft"))).toEqual(["edit", "start", "delete"]);
    expect(enabledOf(input("my_banner", "paused"))).toEqual(["resume", "edit", "end", "delete"]);
  });

  it("종료·반려 = 복사·삭제 · 보류 중이면 삭제 흐림", () => {
    expect(actionsOf(input("feed_member", "rejected"))).toEqual(["delete"]);
    expect(resolveAdsConsoleButtons(input("feed_member", "ended", { payStatus: "held" })).find((x) => x.action === "delete")?.enabled).toBe(false);
  });

  it("돈이 움직이는 조치는 미리보기 표시 · 사유 필수", () => {
    const end = resolveAdsConsoleButtons(input("feed_member", "live")).find((x) => x.action === "end");
    expect(end).toMatchObject({ money: true, reasonRequired: true, tone: "danger" });
  });

  it("종료 미리보기는 환급 있는 종류만", () => {
    expect(adsConsoleActionAllowed(input("feed_member", "live"), "preview_end").ok).toBe(true);
    expect(adsConsoleActionAllowed(input("feed_admin", "live"), "preview_end").ok).toBe(false);
  });
});

describe("노출 중·예약·일시중지 삭제 = 종료하고 삭제 (Owner 2026-12-01 「광고 리스트에 삭제 기능이 없다」)", () => {
  it("삭제 종류가 있으면 노출 중·예약·일시중지에서 삭제 켜짐 · 조치 API 허용", () => {
    for (const kind of ["trade_promotion", "feed_member", "delivery_banner", "popup_admin", "my_banner"] as const) {
      for (const status of ["live", "scheduled", "paused"] as const) {
        const del = resolveAdsConsoleButtons(input(kind, status)).find((x) => x.action === "delete");
        expect(del, `${kind}×${status}`).toMatchObject({ enabled: true, mode: "api", tone: "danger", money: true, reasonRequired: true });
        expect(adsConsoleActionAllowed(input(kind, status), "delete").ok, `${kind}×${status}`).toBe(true);
      }
    }
    expect(adsConsoleDeleteEndsFirst("live")).toBe(true);
    expect(adsConsoleDeleteEndsFirst("scheduled")).toBe(true);
    expect(adsConsoleDeleteEndsFirst("paused")).toBe(true);
    expect(adsConsoleDeleteEndsFirst("ended")).toBe(false);
    expect(adsConsoleDeleteEndsFirst("draft")).toBe(false);
  });

  it("결제 보류 중이면 노출 중이어도 삭제 흐림 (먼저 반려) · 조치 API 거부", () => {
    for (const status of ["live", "scheduled", "paused"] as const) {
      const i = input("feed_member", status, { payStatus: "held" });
      expect(resolveAdsConsoleButtons(i).find((x) => x.action === "delete")).toMatchObject({
        enabled: false,
        reasonKey: "ads_console_reason_held_reject_first",
      });
      expect(adsConsoleActionAllowed(i, "delete")).toEqual({ ok: false, reasonKey: "ads_console_reason_held_reject_first" });
    }
  });

  it("승인 대기 규칙 그대로 — 보류 중이면 「먼저 반려」 · 아니면 「반려로 처리」", () => {
    expect(resolveAdsConsoleButtons(input("feed_member", "pending", { payStatus: "held" })).find((x) => x.action === "delete")?.reasonKey).toBe(
      "ads_console_reason_held_reject_first"
    );
    expect(resolveAdsConsoleButtons(input("feed_member", "pending")).find((x) => x.action === "delete")?.reasonKey).toBe(
      "ads_console_reason_pending_use_reject"
    );
  });

  it("삭제 종류가 없는 행(홈 배너·인트로 소재)은 노출 중에도 편집 화면 이유로 흐림", () => {
    for (const kind of ["home_banner", "intro"] as const) {
      const del = resolveAdsConsoleButtons(input(kind, "live")).find((x) => x.action === "delete");
      expect(del, kind).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_use_editor" });
    }
  });
});
