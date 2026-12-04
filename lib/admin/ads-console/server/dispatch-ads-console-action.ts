/**
 * 광고 통합 조치 — 기존 처리 함수로만 보낸다 (impl-spec §3 · 새 돈 계산 금지).
 *
 * 보내는 곳 (종류 × 조치):
 * - 상위노출·피드 배너·DIPICK 배너/매장 홍보·팝업(신청·캠페인)·당겨서 새로고침의 승인·반려·수정 요청·일시중지·재개·종료·무료/유료 연장
 *   → 공통 조치 `POST /api/admin/advertising-workspace/action` 처리기 그대로
 *   (그 안에서 `runTradePromotionAction` · `runCommunityPromotionOrderAction` · `runFeedAdAdminAction` · `adminRejectFeedAdRequest` ·
 *   `adminTransitionDeliveryAdCampaign` · `adminEndDeliveryAdWithRefund` · `adminExtendDeliveryAdCampaign` ·
 *   `adminActOnPlatformPopupOwnerRequest` · `transitionPlatformPopupCampaign` — 계열별 권한·사유·감사도 그대로)
 * - 팝업·당겨서 새로고침 노출 시작·승인 → `POST /api/admin/platform-popup-campaigns/[id]/transition` (`adminApprovePlatformPopupCampaign`)
 * - 복사 → 광고 등록 화면 링크(조치 API 아님 · 설계 v4 §5-1)
 * - 내정보 배너 노출 시작·일시중지·재개·종료 → `PATCH /api/admin/banners/[id]` (`updateAdminBanner` · 변경 기록·감사)
 * - 인트로 일시중지·재개·종료 → `PATCH /api/admin/launch-intro/pool/[id]` (`updateLaunchIntroPoolCreative` · 판 번호 검사·감사)
 * - 홈 배너·이벤트 배너(상단) 일시중지·재개·종료 → 홈 구성 저장 · 이벤트 배포 저장 (server/operator-banner-actions.ts)
 * - 수정 요청(피드 배너 회원 신청·팝업·당겨서 새로고침) → 저장 표에 수정 요청 상태가 없어 반려 + 사유 앞 「수정 요청:」
 *   (피드 배너 = `adminRejectFeedAdRequest` 보류 포인트 해제 + 회원 「수정 요청」 알림 · 팝업 = 캠페인 반려 전환)
 * - 삭제·되살리기 → `admin_ad_delete` / `admin_ad_undelete` (`handleAdminAdDelete` · `handleAdminAdUndelete`) ·
 *   그 밖 삭제 종류(매장 팝업 신청 · 홈 배너 · 인트로 소재) → `handleAdsConsoleExtraDelete` (server/extra-delete.ts)
 * - 상위노출 무료 연장·기간 수정 → `admin_promotion_extend_free` / `admin_promotion_set_end` (20271201140000 · 돈 움직임 없음 · 감사 1행)
 * - 운영 피드 배너 초안 노출 시작 → `startOperatorFeedAdCampaign` (상태 draft → active/scheduled · 상한 트리거)
 * - 제재 종료 → `sanctionEndAd` (제재 담당 `lib/ads/sanctions/sanction-end.ts`)
 */
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POST as workspaceActionPost } from "@/app/api/admin/advertising-workspace/action/route";
import { POST as popupTransitionPost } from "@/app/api/admin/platform-popup-campaigns/[campaignId]/transition/route";
import { PATCH as myBannerPatch } from "@/app/api/admin/banners/[id]/route";
import { PATCH as introCreativePatch } from "@/app/api/admin/launch-intro/pool/[creativeId]/route";
import { handleAdminAdDelete, handleAdminAdUndelete } from "@/lib/admin/ads-delete/admin-ad-delete-server";
import { eventHeroControl, homeBannerControl } from "@/lib/admin/ads-console/server/operator-banner-actions";
import { adsConsoleRequestChangesReason, isOperatorBannerControl } from "@/lib/admin/ads-console/operator-banner-plan";
import { handleAdsConsoleExtraDelete } from "@/lib/admin/ads-console/server/extra-delete";
import { adsConsoleRequestChangesIsReject, isAdsConsoleExtraDeleteKind } from "@/lib/admin/ads-console/action-matrix";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { startOperatorFeedAdCampaign } from "@/lib/admin/ads-console/server/start-operator-feed-ad";
import { sanctionEndAd } from "@/lib/ads/sanctions/sanction-end";
import { adminEndOwnerPopupWithRefund } from "@/lib/ads/sanctions/owner-popup-end";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { invalidatePromotionLiveSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { adsConsoleEndFault, isAdsConsoleEndReason } from "@/lib/admin/ads-console/end-reasons";
import type { AdsConsoleRowWithSource } from "@/lib/admin/ads-console/list-model";
import type { AdsConsoleApiAction, AdsConsoleSanctionReason } from "@/lib/admin/ads-console/types";
import { ADS_CONSOLE_SANCTION_REASONS } from "@/lib/admin/ads-console/types";

export type AdsConsoleActionPayload = {
  reason?: string;
  internalReason?: string;
  /** 종료 사유: operator(운영 사유) · advertiser(광고주 사유) */
  endReason?: string;
  sanctionReason?: string;
  memo?: string;
  days?: number;
  /** 배달 광고 동시 처리 보호 — 상세에서 본 판 */
  expectedLifecycle?: string;
  expectedUpdatedAt?: string;
  lang?: string;
  /** 제재 종료가 신고에서 왔을 때 그 신고 id (제재 담당이 처리됨으로 바꾼다) */
  reportId?: string;
  /** 삭제 미리보기 — 쓰기 없이 방식(완전 삭제·삭제 표시·종료하고 삭제)·환급 예정만 (`admin_ad_delete` p_preview) */
  preview?: boolean;
  /** 삭제(종료하고 삭제) 귀책: operator(운영 사유) · advertiser(광고주 사유) — 결제한 광고만 DB 가 요구한다 */
  fault?: string;
  /** 상위노출 기간 수정 — 새 종료 시각(ISO) · 지금 종료보다 뒤만 */
  endAt?: string;
  /** 삭제됨 행의 영구 삭제 (홈 배너 · 인트로 소재만 · 설계 v4 5-1) */
  purge?: boolean;
};

/** 상위노출 무료 연장·기간 수정 DB 오류 → HTTP 상태 */
export function promotionPeriodErrorStatus(code: string): number {
  if (code === "forbidden") return 403;
  if (code === "not_found") return 404;
  if (code === "not_running" || code === "extend_cap_exceeded") return 409;
  if (code === "reason_required" || code === "days_out_of_range" || code === "end_required" || code === "end_not_later") return 400;
  return 500;
}

/** 제재 종료 쓰기 권한 키 (종류별 원래 처리기와 같은 키) */
export function adsConsoleSanctionPermissionKey(kind: AdsConsoleRowWithSource["kind"]): "business" | "ads" {
  return kind === "delivery_banner" || kind === "delivery_sponsored" || kind === "popup_owner" ? "business" : "ads";
}

function subRequest(req: NextRequest, path: string, method: "POST" | "PATCH", body: unknown): NextRequest {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new NextRequest(new URL(path, req.url), { method, headers, body: JSON.stringify(body) });
}

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

type WorkspaceFamily =
  | "boost_trade"
  | "boost_community"
  | "feed_banner"
  | "delivery_banner"
  | "delivery_sponsored"
  | "platform_popup_request"
  | "platform_popup_campaign";

function workspaceFamilyOf(row: AdsConsoleRowWithSource): WorkspaceFamily | null {
  switch (row.kind) {
    case "trade_promotion":
      return "boost_trade";
    case "community_promotion":
      return "boost_community";
    case "feed_member":
    case "feed_admin":
    case "feed_event":
      return "feed_banner";
    case "delivery_banner":
      return "delivery_banner";
    case "delivery_sponsored":
      return "delivery_sponsored";
    case "popup_owner":
      return row.family === "popup_request" ? "platform_popup_request" : "platform_popup_campaign";
    case "popup_admin":
    case "ptr":
      return "platform_popup_campaign";
    default:
      return null;
  }
}

/** 피드 배너: 회원 신청은 신청 id(공통 처리기가 신청·캠페인 둘 다 받는다), 운영·이벤트는 캠페인 id */
function workspaceEntityId(row: AdsConsoleRowWithSource): string {
  if (row.kind === "feed_admin" || row.kind === "feed_event") return row.linkedCampaignId || row.id;
  return row.id;
}

export async function dispatchAdsConsoleAction(
  req: NextRequest,
  ctx: {
    sb: SupabaseClient;
    adminUserId: string;
    row: AdsConsoleRowWithSource;
    action: AdsConsoleApiAction;
    payload: AdsConsoleActionPayload;
  }
): Promise<NextResponse> {
  const { row, action, payload } = ctx;
  const reason = String(payload.reason ?? "").trim();
  const family = workspaceFamilyOf(row);
  const ws = (body: Record<string, unknown>) =>
    workspaceActionPost(
      subRequest(req, "/api/admin/advertising-workspace/action", "POST", {
        family,
        entityId: workspaceEntityId(row),
        reason,
        internalReason: payload.internalReason,
        expectedLifecycle: payload.expectedLifecycle,
        expectedUpdatedAt: payload.expectedUpdatedAt,
        ...body,
      })
    );

  // ── 삭제·되살리기 (원장 삭제 종류)
  if (action === "delete" || action === "undelete") {
    if (!row.deleteKind) return fail("not_deletable", 400);
    if (isAdsConsoleExtraDeleteKind(row.deleteKind)) {
      return handleAdsConsoleExtraDelete(req, {
        sb: ctx.sb,
        adminUserId: ctx.adminUserId,
        kind: row.deleteKind,
        id: row.id,
        reason,
        preview: action === "delete" && payload.preview === true,
        undelete: action === "undelete",
        // 삭제됨 행의 「영구 삭제」 — 화면이 삭제됨 행에서 보낸 요청만 (delete-flow.ts `purge`)
        purge: action === "delete" && payload.purge === true,
      });
    }
    const sub = subRequest(
      req,
      `/api/admin/ads/${action}`,
      "POST",
      action === "delete"
        ? {
            kind: row.deleteKind,
            id: row.id,
            reason,
            ...(payload.preview === true ? { preview: true } : {}),
            ...(payload.fault != null ? { fault: payload.fault } : {}),
          }
        : { kind: row.deleteKind, id: row.id, reason }
    );
    return action === "delete" ? handleAdminAdDelete(sub) : handleAdminAdUndelete(sub);
  }

  // ── 제재 종료 (환급 0 · 사유 코드 필수 · 광고주 알림 = 제재 담당 함수)
  if (action === "sanction_end") {
    // 쓰기 키 = 종류별 원래 처리기와 같다: 배달 광고·매장 팝업 = business · 그 밖 = ads (통합 조치 route 는 이 종류들의 ads 검사를 건너뛴다)
    const gate = await requireAdminPermission(adsConsoleSanctionPermissionKey(row.kind));
    if (!gate.ok) return gate.response;
    const code = String(payload.sanctionReason ?? "");
    if (!(ADS_CONSOLE_SANCTION_REASONS as readonly string[]).includes(code)) return fail("sanction_reason_required", 400);
    const res = await sanctionEndAd({
      kind: row.kind,
      id: row.id,
      adminId: ctx.adminUserId,
      reasonCode: code as AdsConsoleSanctionReason,
      memo: String(payload.memo ?? reason).trim() || null,
      reportId: typeof payload.reportId === "string" && payload.reportId.trim() ? payload.reportId.trim() : null,
      sb: ctx.sb,
    });
    if (!res.ok) return fail(res.error, res.httpStatus);
    return NextResponse.json(res);
  }

  // ── 노출 시작 (초안)
  if (action === "start") {
    if (row.kind === "feed_admin") {
      if (!parseAdminReason(reason)) return fail("reason_required", 400);
      const id = row.linkedCampaignId || row.id;
      const res = await startOperatorFeedAdCampaign(ctx.sb, id);
      if (!res.ok) return fail(res.error, res.httpStatus);
      await appendAdminRouteAudit(ctx.sb, req, {
        actorId: ctx.adminUserId,
        targetType: "feed_ad_campaign",
        targetId: id,
        action: "feed_ad_campaign.start",
        before: { status: res.before.status ?? null },
        after: { status: res.status, reason },
      });
      return NextResponse.json({ ok: true, status: res.status });
    }
    if (row.kind === "popup_admin" || row.kind === "ptr") {
      const startMs = Date.parse(row.startAt ?? "");
      const future = Number.isFinite(startMs) && startMs > Date.now();
      return popupTransitionPost(
        subRequest(req, `/api/admin/platform-popup-campaigns/${row.id}/transition`, "POST", {
          action: "approve",
          activate: !future,
          schedule: future,
          reason,
        }),
        { params: Promise.resolve({ campaignId: row.id }) }
      );
    }
    if (row.kind === "my_banner") {
      if (!parseAdminReason(reason)) return fail("reason_required", 400);
      return myBannerPatch(subRequest(req, `/api/admin/banners/${row.id}`, "PATCH", { status: "active" }), {
        params: Promise.resolve({ id: row.id }),
      });
    }
    return fail("unsupported_action", 400);
  }

  // ── 복사 = 광고 등록 화면(`/admin/advertising/new?copyFrom=<종류>:<id>` · 판정 표가 링크로 낸다 · 설계 v4 §5-1)
  if (action === "copy") return fail("use_register_screen", 400);

  // ── 내정보 배너 · 인트로 (각 기존 수정 함수)
  if (row.kind === "my_banner") {
    if (!parseAdminReason(reason)) return fail("reason_required", 400);
    const status = action === "pause" ? "paused" : action === "resume" ? "active" : action === "end" ? "expired" : null;
    if (!status) return fail("unsupported_action", 400);
    return myBannerPatch(subRequest(req, `/api/admin/banners/${row.id}`, "PATCH", { status }), {
      params: Promise.resolve({ id: row.id }),
    });
  }
  if (row.kind === "intro") {
    if (!parseAdminReason(reason)) return fail("reason_required", 400);
    const status = action === "pause" ? "paused" : action === "resume" ? "active" : action === "end" ? "ended" : null;
    if (!status) return fail("unsupported_action", 400);
    return introCreativePatch(
      subRequest(req, `/api/admin/launch-intro/pool/${row.id}`, "PATCH", {
        status,
        expectedUpdatedAt: payload.expectedUpdatedAt ?? row.at,
      }),
      { params: Promise.resolve({ creativeId: row.id }) }
    );
  }

  // ── 상위노출 무료 연장·기간 수정 (돈 움직임 없음 · DB 함수가 감사 1행)
  if ((row.kind === "trade_promotion" || row.kind === "community_promotion") && (action === "extend_free" || action === "edit_period")) {
    if (!parseAdminReason(reason)) return fail("reason_required", 400);
    let rpc: { data: unknown; error: { message: string } | null };
    if (action === "extend_free") {
      const days = Math.trunc(Number(payload.days ?? 0));
      if (!Number.isFinite(days) || days < 1) return fail("days_required", 400);
      rpc = await ctx.sb.rpc("admin_promotion_extend_free", {
        p_order_id: row.id,
        p_admin: ctx.adminUserId,
        p_days: days,
        p_reason: reason,
      });
    } else {
      const endMs = Date.parse(String(payload.endAt ?? ""));
      if (!Number.isFinite(endMs)) return fail("end_required", 400);
      rpc = await ctx.sb.rpc("admin_promotion_set_end", {
        p_order_id: row.id,
        p_admin: ctx.adminUserId,
        p_end_at: new Date(endMs).toISOString(),
        p_reason: reason,
      });
    }
    /** 광고 기간이 바뀌었을 수 있다 — 글 상세의 광고 여부 공유 캐시 지움 (공개 콘텐츠 공유 캐시 1단계) */
    invalidatePromotionLiveSharedCache();
    if (rpc.error) {
      console.error("[ads-console action] promotion period", rpc.error.message);
      return fail("period_update_failed", 500);
    }
    const out = (rpc.data ?? {}) as Record<string, unknown>;
    if (out.ok !== true) {
      const code = typeof out.error === "string" ? out.error : "period_update_failed";
      return NextResponse.json(
        { ok: false, error: code, maxDays: out.max_days ?? null, capEndAt: out.cap_end_at ?? null },
        { status: promotionPeriodErrorStatus(code) }
      );
    }
    return NextResponse.json({ ok: true, endAt: out.end_at ?? null, previousEndAt: out.previous_end_at ?? null, money: "none" });
  }
  if (action === "edit_period") return fail("unsupported_action", 400);

  // ── 홈 배너 · 이벤트 배너(상단) 일시중지·재개·종료 (기존 저장 경로 · 홈 구성은 읽은 판 번호로만)
  if ((row.kind === "home_banner" || row.kind === "event_hero") && isOperatorBannerControl(action)) {
    if (!parseAdminReason(reason)) return fail("reason_required", 400);
    if (row.kind === "home_banner") return homeBannerControl(req, { bannerId: row.id, action });
    return eventHeroControl(req, { sb: ctx.sb, adminUserId: ctx.adminUserId, distributionId: row.id, action, reason });
  }

  // ── 수정 요청 = 반려 + 사유 앞 「수정 요청:」 (저장 표에 수정 요청 상태 없음 · `adsConsoleRequestChangesIsReject`)
  if (action === "request_changes" && adsConsoleRequestChangesIsReject(row.kind)) {
    if (!parseAdminReason(reason)) return fail("reason_required", 400);
    const prefixed = adsConsoleRequestChangesReason(reason, payload.lang);
    if (row.kind === "feed_member") return ws({ action: "reject", reason: prefixed, noticeKind: "changes_requested" });
    return popupTransitionPost(
      subRequest(req, `/api/admin/platform-popup-campaigns/${row.id}/transition`, "POST", {
        action: "transition",
        nextStatus: "rejected",
        nextApproval: "rejected",
        reason: prefixed,
      }),
      { params: Promise.resolve({ campaignId: row.id }) }
    );
  }

  if (!family) return fail("unsupported_action", 400);

  // ── 팝업·당겨서 새로고침 승인(검토 → 노출) · 매장 팝업 캠페인 반려
  if (family === "platform_popup_campaign" && (action === "approve" || action === "reject")) {
    if (action === "approve") {
      const startMs = Date.parse(row.startAt ?? "");
      const future = Number.isFinite(startMs) && startMs > Date.now();
      return popupTransitionPost(
        subRequest(req, `/api/admin/platform-popup-campaigns/${row.id}/transition`, "POST", {
          action: "approve",
          activate: !future,
          schedule: future,
          reason,
        }),
        { params: Promise.resolve({ campaignId: row.id }) }
      );
    }
    return popupTransitionPost(
      subRequest(req, `/api/admin/platform-popup-campaigns/${row.id}/transition`, "POST", {
        action: "transition",
        nextStatus: "rejected",
        nextApproval: "rejected",
        reason,
      }),
      { params: Promise.resolve({ campaignId: row.id }) }
    );
  }

  switch (action) {
    case "approve":
    case "reject":
    case "request_changes":
    case "pause":
    case "resume":
      return ws({ action });
    case "end":
    case "preview_end": {
      const preview = action === "preview_end";
      if (row.kind === "popup_owner" && family === "platform_popup_campaign") {
        // 사장님 유료 팝업 중간 종료 — 다른 Cash 광고와 같은 규칙(운영 사유만 남은 기간 Cash 환급 · 제재 담당 RPC).
        // 재감사 v2 §4-1 결정 1: 운영 사유 종료 = 남은 기간 Cash 환급(돈 처리) → 돈 처리 단일 가드(재무 키 + 사유 2자 + 감사).
        // 사장님 사유 종료·미리보기는 돈이 움직이지 않아 예전 쓰기 키(business) 그대로.
        const moneyGate =
          !preview && payload.endReason === "operator"
            ? await requireAdminMoneyAction("ownerPopupEndRefund", req, { reason })
            : null;
        const gate = moneyGate ?? (await requireAdminPermission("business"));
        if (!gate.ok) return gate.response;
        const endReason = preview ? "operator" : payload.endReason;
        if (!isAdsConsoleEndReason(endReason)) return fail("end_reason_required", 400);
        if (endReason === "policy") return fail("use_sanction_end", 400);
        const ended = await adminEndOwnerPopupWithRefund(ctx.sb, {
          campaignId: row.id,
          adminUserId: gate.actor.userId,
          fault: endReason === "operator" ? "operator" : "owner",
          reason: preview ? reason || "preview" : reason,
          preview,
        });
        if (!ended.ok) return fail(ended.error, ended.httpStatus);
        if (moneyGate?.ok) {
          await moneyGate.audit({
            targetType: "platform_popup_campaign",
            targetId: row.id,
            after: { fault: endReason, refundAmount: ended.refundAmount },
          });
        }
        return NextResponse.json({
          ok: true,
          preview: ended.preview ? { refundAmount: ended.refundAmount, paidAmount: ended.paidAmount } : null,
          refundAmount: ended.refundAmount,
          paidAmount: ended.paidAmount,
        });
      }
      if (family === "platform_popup_campaign") {
        if (preview) return fail("preview_not_supported", 400);
        return ws({ action: "end" });
      }
      const endReason = preview ? "operator" : payload.endReason;
      if (!preview && row.advertiserClass !== "operator" && !isAdsConsoleEndReason(endReason)) {
        return fail("end_reason_required", 400);
      }
      if (endReason === "policy") return fail("use_sanction_end", 400);
      const fault = adsConsoleEndFault(isAdsConsoleEndReason(endReason) ? endReason : null, row.advertiserClass);
      if (!fault) return fail("end_reason_required", 400);
      return ws({ action: "end", fault, preview });
    }
    case "extend_free":
    case "extend_paid": {
      const days = Math.trunc(Number(payload.days ?? 0));
      if (!Number.isFinite(days) || days < 1) return fail("days_required", 400);
      return ws({
        action: "extend_compensation",
        requestedDays: days,
        extensionKind: action === "extend_paid" ? "PAID" : "ADMIN_FREE_COMPENSATION",
      });
    }
    default:
      return fail("unsupported_action", 400);
  }
}
