/**
 * 어드민 광고 삭제·삭제 취소 서버 처리 (설계 §3-2 · §4 · R2 · 2026-11-07) — `POST /api/admin/ads/delete` · `undelete` 공용.
 * 권한 = 권한 표(`adminAdKindWriteRequirement`) · 사유 필수(2자) · 처리 = DB 함수 1번(한 트랜잭션 · 감사 1행).
 * 응답 오류는 코드 + 한국어 문구만 (DB 원문은 서버 로그만).
 */
import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminApiActor, type AdminApiActor } from "@/lib/admin/require-admin-permission";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import {
  adminAdKindWritePermissionKey,
  isAdminAdDeleteKind,
  type AdminAdDeleteKind,
} from "@/lib/admin/access/admin-ads-authority";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import {
  ADMIN_AD_DELETE_PREVIEW_REASON,
  adminAdDeleteErrorMessageKey,
  adminAdDeleteErrorStatus,
  parseAdminAdDeletePlan,
} from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { translate } from "@/lib/i18n/messages";
import { notifyCommunityPromotionEnded } from "@/lib/notifications/notify-community-moderation";
import { notifyTradePromotionDecision } from "@/lib/notifications/notify-trade-moderation";
import { invalidatePromotionLiveSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";
import { invalidateEventHeroBannersSharedCache } from "@/lib/platform-promotion-distribution/event-hero-banners-shared-cache.server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function adminAdDeleteError(code: string, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json(
    { ok: false, error: code, message: translate("ko", adminAdDeleteErrorMessageKey(code)), ...(extra ?? {}) },
    { status: adminAdDeleteErrorStatus(code) }
  );
}

type ParsedBody = { kind: AdminAdDeleteKind; id: string; reason: string; raw: Record<string, unknown> };

async function parseAdminAdDeleteBody(req: Request): Promise<ParsedBody | NextResponse> {
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") return adminAdDeleteError("invalid_json");
  if (!isAdminAdDeleteKind(raw.kind)) return adminAdDeleteError("invalid_kind");
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!UUID_RE.test(id)) return adminAdDeleteError("invalid_id");
  // 미리보기(쓰기 없음)는 확인창에서 사유를 받기 전에 부른다 — DB 가 사유 2자를 요구하므로 고정 표시값을 넘긴다(감사·기록에 남지 않음).
  const reason = parseAdminReason(raw.reason) ?? (raw.preview === true ? ADMIN_AD_DELETE_PREVIEW_REASON : null);
  if (!reason) return adminAdDeleteError("reason_required");
  return { kind: raw.kind, id, reason, raw };
}

/** 사장님 팝업인지 — 권한 표에서 사장님 팝업은 business. 조회에 실패하면 null(= 처리하지 않고 막는다). */
async function isOwnerPopup(sb: SupabaseClient, id: string): Promise<boolean | null> {
  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .select("owner_store_id, owner_request_id")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[admin/ads/delete] popup owner lookup failed", error.message);
    return null;
  }
  if (!data) return false;
  const row = data as { owner_store_id?: string | null; owner_request_id?: string | null };
  return Boolean(row.owner_store_id || row.owner_request_id);
}

type AdminActorGate = { ok: true; actor: AdminApiActor; sb: SupabaseClient } | { ok: false; response: NextResponse };

/**
 * 권한 표 가드 — 통과하면 actor·sb. 재감사 v2 §4-8: 관리자 확인(`requireAdminApiActor`)을 본문 검사보다 먼저 하고,
 * 그 결과(`base`)로 종류별 키만 더 본다 — 관리자가 아닌 요청에 입력 검사 결과를 돌려주지 않는다.
 */
export async function requireAdminAdKindWriter(
  kind: AdminAdDeleteKind,
  id: string,
  baseGate?: AdminActorGate
): Promise<AdminActorGate> {
  const base = baseGate ?? (await requireAdminApiActor());
  if (!base.ok) return base;
  let ownerPopup = false;
  if (kind === "popup_campaign") {
    const owner = await isOwnerPopup(base.sb, id);
    if (owner == null) return { ok: false, response: adminAdDeleteError("delete_check_failed") };
    ownerPopup = owner;
  }
  const key = adminAdKindWritePermissionKey(kind, { ownerPopup });
  if (!base.actor.isSuperAdmin && !permissionKeyAllowed(base.actor.permissions, key)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "forbidden_permission",
          permission: key,
          message: translate("ko", "admin_ad_delete_err_forbidden"),
        },
        { status: 403 }
      ),
    };
  }
  return base;
}

/**
 * 가드 순서 단일 정의 (어드민 재감사 v2 결정 7 · 2026-12-04): ① 관리자 확인 ② 본문 검사 ③ 종류별 권한 표.
 * 본문을 먼저 읽으면 로그인하지 않은 요청에도 검사 결과(400)를 알려 준다.
 */
async function gateThenParse(req: Request): Promise<{ parsed: ParsedBody; gate: { ok: true; actor: AdminApiActor; sb: SupabaseClient } } | NextResponse> {
  const base = await requireAdminApiActor();
  if (!base.ok) return base.response;
  const parsed = await parseAdminAdDeleteBody(req);
  if (parsed instanceof NextResponse) return parsed;
  const gate = await requireAdminAdKindWriter(parsed.kind, parsed.id, base);
  if (!gate.ok) return gate.response;
  return { parsed, gate };
}

function faultFromBody(raw: Record<string, unknown>): "operator" | "advertiser" | null {
  return raw.fault === "operator" || raw.fault === "advertiser" ? raw.fault : null;
}

async function handleAdminAdDeleteWithoutPoolInvalidate(req: Request): Promise<NextResponse> {
  const checked = await gateThenParse(req);
  if (checked instanceof NextResponse) return checked;
  const { parsed, gate } = checked;
  if (parsed.raw.fault != null && faultFromBody(parsed.raw) == null) return adminAdDeleteError("invalid_fault");

  const preview = parsed.raw.preview === true;
  // 재감사 v2 §4-1 결정 1: 삭제·종료 환급 = 돈 처리 → 재무 키 + 사유 2자 (`requireAdminMoneyAction("adDeleteRefund")`).
  // DB 함수(admin_ad_delete)가 환급을 내는 경우는 결제된 진행 중 광고를 운영 귀책(fault=operator)으로 끝낼 때뿐이다
  // (회원·사장님 귀책은 환급 0, 결제 없는 광고는 귀책 없음). 감사 줄은 DB 함수가 같은 트랜잭션에서 사유·귀책·환급을 담아 남긴다.
  if (!preview && faultFromBody(parsed.raw) === "operator") {
    const money = await requireAdminMoneyAction("adDeleteRefund", req, {
      reason: parsed.raw.reason,
      auditedBy: "admin_ad_delete → audit_logs ad.delete (20271107210001)",
    });
    if (!money.ok) return money.response;
  }
  const { data, error } = await gate.sb.rpc("admin_ad_delete", {
    p_kind: parsed.kind,
    p_id: parsed.id,
    p_admin: gate.actor.userId,
    p_reason: parsed.reason,
    p_fault: faultFromBody(parsed.raw),
    p_preview: preview,
  });
  invalidatePromotionLiveSharedCache();
  // DB 함수가 이벤트 배너 배포를 끄거나(삭제) 되돌린다 — 배너 공유 기억도 지운다(2026-12-05 재감사)
  invalidateEventHeroBannersSharedCache();
  if (error) {
    // 종료 단계 실패는 DB 가 예외로 전부 되돌린다(admin_ad_delete_end_failed) — 원문은 로그만.
    console.error("[admin/ads/delete] rpc failed", error.message);
    return adminAdDeleteError(String(error.message ?? "").includes("admin_ad_delete_end_failed") ? "end_failed" : "delete_failed");
  }
  const out = (data ?? {}) as Record<string, unknown>;
  if (out.ok !== true) {
    const code = typeof out.error === "string" ? out.error : "delete_failed";
    return adminAdDeleteError(code, code === "fault_required" ? { needsFault: true } : undefined);
  }
  const plan = parseAdminAdDeletePlan(out);
  // 상위노출 종료 알림 — 도메인 종료(거래 runTradePromotionAction · 커뮤니티 runCommunityPromotionOrderAction)와 같이 커밋 뒤 웹이 보낸다.
  if (!preview && plan.mode === "end_and_soft" && (parsed.kind === "community_promotion" || parsed.kind === "trade_promotion")) {
    try {
      const { data: order } = await gate.sb
        .from("point_promotion_orders")
        .select("user_id")
        .eq("id", parsed.id)
        .maybeSingle();
      const userId = (order as { user_id?: string } | null)?.user_id ?? null;
      const refundPoints = plan.refundUnit === "point" ? plan.refundAmount : 0;
      if (parsed.kind === "community_promotion") {
        await notifyCommunityPromotionEnded(gate.sb, { userId, orderId: parsed.id, refundPoints, reason: parsed.reason });
      } else {
        await notifyTradePromotionDecision(gate.sb, {
          userId,
          orderId: parsed.id,
          kind: "ended",
          points: refundPoints,
          reason: parsed.reason,
        });
      }
    } catch (e) {
      console.error("[admin/ads/delete] promotion end notify", e);
    }
  }
  return NextResponse.json({ ok: true, preview, kind: parsed.kind, id: parsed.id, plan });
}

async function handleAdminAdUndeleteWithoutPoolInvalidate(req: Request): Promise<NextResponse> {
  const checked = await gateThenParse(req);
  if (checked instanceof NextResponse) return checked;
  const { parsed, gate } = checked;
  const { data, error } = await gate.sb.rpc("admin_ad_undelete", {
    p_kind: parsed.kind,
    p_id: parsed.id,
    p_admin: gate.actor.userId,
    p_reason: parsed.reason,
  });
  invalidatePromotionLiveSharedCache();
  // DB 함수가 이벤트 배너 배포를 끄거나(삭제) 되돌린다 — 배너 공유 기억도 지운다(2026-12-05 재감사)
  invalidateEventHeroBannersSharedCache();
  if (error) {
    console.error("[admin/ads/undelete] rpc failed", error.message);
    return adminAdDeleteError("undelete_failed");
  }
  const out = (data ?? {}) as Record<string, unknown>;
  if (out.ok !== true) return adminAdDeleteError(typeof out.error === "string" ? out.error : "undelete_failed");
  return NextResponse.json({ ok: true, kind: parsed.kind, id: parsed.id });
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
async function handleAdminAdDeleteImpl(
  ...args: Parameters<typeof handleAdminAdDeleteWithoutPoolInvalidate>
): ReturnType<typeof handleAdminAdDeleteWithoutPoolInvalidate> {
  try {
    return await handleAdminAdDeleteWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
async function handleAdminAdUndeleteImpl(
  ...args: Parameters<typeof handleAdminAdUndeleteWithoutPoolInvalidate>
): ReturnType<typeof handleAdminAdUndeleteWithoutPoolInvalidate> {
  try {
    return await handleAdminAdUndeleteWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function handleAdminAdDelete(...args: Parameters<typeof handleAdminAdDeleteImpl>): ReturnType<typeof handleAdminAdDeleteImpl> {
  try {
    return await handleAdminAdDeleteImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function handleAdminAdUndelete(...args: Parameters<typeof handleAdminAdUndeleteImpl>): ReturnType<typeof handleAdminAdUndeleteImpl> {
  try {
    return await handleAdminAdUndeleteImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}
