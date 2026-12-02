/**
 * 삭제 종류가 `admin_ad_delete` 밖인 광고의 삭제·되살리기·영구 삭제 (설계 plan.html v3 §5-2 · v4 5-1 · 6-3 · Owner 승인 2026-12-01).
 * - 매장 팝업 신청(캠페인 만들기 전 · `popup_owner_request`) → DB `admin_ad_delete_extra` / `admin_ad_undelete_extra`
 *   (20271201140000 · 삭제 표시 · 결제 확보 = payment_held · 검토 중 = status_not_deletable · 감사 1행 `ad.delete`).
 *   쓰기 키 = business (매장 팝업 — 원래 처리기와 같은 키).
 * - 홈 배너(`home_banner`) → 기존 홈 구성 저장 `PUT /api/admin/home-layout` (판 번호 검사 · settings 키 · 감사 home_layout.update).
 *   삭제 = 삭제 표시(`deletedAt` + 숨김 · 노출 중이면 먼저 종료) → 삭제됨 목록 → 되살리기(표시만 지움) / 영구 삭제(배열에서 뺌 ·
 *   원본은 광고 감사 before 에 남김). 계획은 `home-banner-delete-plan.ts`.
 * - 인트로 소재(`intro_creative`) → 소재 행 삭제 표시(`deleted_at` + 상태 ended · 읽은 updated_at 일 때만 · 20271201180000)
 *   → 되살리기(표시만 지움) / 영구 삭제(삭제 표시된 행만 지움 · 안 쓰는 그림 정리 · 원본은 감사 before). 쓰기 키 = ads.
 * 영구 삭제는 화면이 삭제됨 행에서 보낸 요청(`purge: true`)만 — 표시 없이 이미 삭제된 행에 온 삭제는 `already_deleted`(두 번 누름 방지).
 * 응답 모양은 `admin_ad_delete` 경로(`handleAdminAdDelete`)와 같다 → 삭제 흐름(delete-flow.ts)이 그대로 쓴다.
 */
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PUT as homeLayoutPut } from "@/app/api/admin/home-layout/route";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import {
  homeBannerDeleteEndsFirst,
  planHomeBannerPurge,
  planHomeBannerRestore,
  planHomeBannerSoftDelete,
} from "@/lib/admin/ads-console/home-banner-delete-plan";
import { isHomeBannerDeleted } from "@/lib/home/home-layout-contract";
import {
  deleteLaunchIntroPoolCreative,
  restoreLaunchIntroPoolCreative,
  softDeleteLaunchIntroPoolCreative,
} from "@/lib/launch-intro/pool-server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import {
  ADMIN_AD_DELETE_PREVIEW_REASON,
  parseAdminAdDeletePlan,
} from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { adminAdDeleteError } from "@/lib/admin/ads-delete/admin-ad-delete-server";
import type { AdsConsoleExtraDeleteKind } from "@/lib/admin/ads-console/action-matrix";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";

/** 홈 배너·인트로 소재 삭제 계획 — 삭제 표시(되살리기 가능) · 돈 없음 */
export const HOME_BANNER_DELETE_PLAN = { mode: "soft", refund_amount: 0, paid_amount: 0, refund_unit: "none", needs_fault: false } as const;
/** 영구 삭제 계획 — 되돌릴 수 없다(원본은 감사 기록에 남는다) */
export const ADS_CONSOLE_PURGE_PLAN = { mode: "hard", refund_amount: 0, paid_amount: 0, refund_unit: "none", needs_fault: false } as const;

/** 삭제 표시 계획 + 노출 중이면 「종료하고 삭제」 표시 */
export function adsConsoleSoftDeletePlan(endsFirst: boolean) {
  return { ...parseAdminAdDeletePlan(HOME_BANNER_DELETE_PLAN), endsFirst };
}

/** 영구 삭제 계획 (`purge` 표시 — 확인창이 「영구 삭제」 문구를 쓴다) */
export function adsConsolePurgePlan() {
  return { ...parseAdminAdDeletePlan(ADS_CONSOLE_PURGE_PLAN), endsFirst: false, purge: true };
}

function subRequest(req: NextRequest, path: string, method: "PUT", body?: unknown): NextRequest {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  if (body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(new URL(path, req.url), {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function handleAdsConsoleExtraDeleteWithoutPoolInvalidate(
  req: NextRequest,
  ctx: {
    sb: SupabaseClient;
    adminUserId: string;
    kind: AdsConsoleExtraDeleteKind;
    id: string;
    reason: string;
    preview: boolean;
    undelete: boolean;
    /** 삭제됨 행의 「영구 삭제」 (화면이 삭제됨 행에서 보낸 요청만) */
    purge?: boolean;
  }
): Promise<NextResponse> {
  const reason = parseAdminReason(ctx.reason) ?? (ctx.preview ? ADMIN_AD_DELETE_PREVIEW_REASON : null);
  if (!reason) return adminAdDeleteError("reason_required");
  const op: ExtraOp = ctx.undelete ? "undelete" : ctx.purge === true ? "purge" : "delete";
  if (ctx.kind === "home_banner") return homeBannerOp(req, ctx.sb, ctx.adminUserId, ctx.id, reason, ctx.preview, op);
  if (ctx.kind === "intro_creative") return introCreativeOp(req, ctx.sb, ctx.adminUserId, ctx.id, reason, ctx.preview, op);
  if (op === "purge") return adminAdDeleteError("status_not_deletable");

  // 매장 팝업 신청 — business 키 (통합 조치 route 는 매장 팝업의 ads 검사를 건너뛴다)
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const { data, error } = ctx.undelete
    ? await ctx.sb.rpc("admin_ad_undelete_extra", {
        p_kind: ctx.kind,
        p_id: ctx.id,
        p_admin: gate.actor.userId,
        p_reason: reason,
      })
    : await ctx.sb.rpc("admin_ad_delete_extra", {
        p_kind: ctx.kind,
        p_id: ctx.id,
        p_admin: gate.actor.userId,
        p_reason: reason,
        p_preview: ctx.preview,
      });
  if (error) {
    console.error("[ads-console extra delete] rpc failed", error.message);
    return adminAdDeleteError(ctx.undelete ? "undelete_failed" : "delete_failed");
  }
  const out = (data ?? {}) as Record<string, unknown>;
  if (out.ok !== true) return adminAdDeleteError(typeof out.error === "string" ? out.error : "delete_failed");
  if (ctx.undelete) return NextResponse.json({ ok: true, kind: ctx.kind, id: ctx.id });
  return NextResponse.json({ ok: true, preview: ctx.preview, kind: ctx.kind, id: ctx.id, plan: parseAdminAdDeletePlan(out) });
}

type ExtraOp = "delete" | "undelete" | "purge";

/** 홈 구성 저장 실패 → 오류 (409 = 읽은 뒤 다른 저장이 먼저 들어감 · 덮어쓰지 않고 멈춘다 · 403 = settings 권한 없음) */
async function homeLayoutSaveError(res: Response, op: ExtraOp): Promise<NextResponse> {
  if (res.status === 409) return adminAdDeleteError("stale_state");
  if (res.status === 403) return adminAdDeleteError("forbidden");
  const j = (await res.json().catch(() => ({}))) as { error?: string };
  console.error("[ads-console extra delete] home layout save failed", res.status, j.error ?? "");
  return adminAdDeleteError(op === "undelete" ? "undelete_failed" : "delete_failed");
}

async function homeBannerOp(
  req: NextRequest,
  sb: SupabaseClient,
  adminUserId: string,
  bannerId: string,
  reason: string,
  preview: boolean,
  op: ExtraOp
): Promise<NextResponse> {
  let current: Awaited<ReturnType<typeof loadHomeLayoutFromStore>>;
  try {
    current = await loadHomeLayoutFromStore();
  } catch (e) {
    console.error("[ads-console extra delete] home layout read failed", e instanceof Error ? e.message : e);
    return adminAdDeleteError(op === "undelete" ? "undelete_failed" : "delete_failed");
  }
  const banner = current.source === "db" ? current.config.banners.find((b) => b.id === bannerId) : undefined;
  if (!banner) return adminAdDeleteError("not_found");
  const nowIso = new Date().toISOString();

  if (preview) {
    if (op !== "delete" && op !== "purge") return adminAdDeleteError("invalid_json");
    if (op === "purge") {
      if (!isHomeBannerDeleted(banner)) return adminAdDeleteError("not_deleted");
      return NextResponse.json({ ok: true, preview: true, kind: "home_banner", id: bannerId, plan: adsConsolePurgePlan() });
    }
    if (isHomeBannerDeleted(banner)) return adminAdDeleteError("already_deleted");
    const plan = adsConsoleSoftDeletePlan(homeBannerDeleteEndsFirst(banner, Date.parse(nowIso)));
    return NextResponse.json({ ok: true, preview: true, kind: "home_banner", id: bannerId, plan });
  }

  const planned =
    op === "undelete"
      ? planHomeBannerRestore(current.config, bannerId)
      : op === "purge"
        ? planHomeBannerPurge(current.config, bannerId)
        : planHomeBannerSoftDelete(current.config, bannerId, nowIso);
  if (!planned.ok) return adminAdDeleteError(planned.error);
  const res = await homeLayoutPut(
    subRequest(req, "/api/admin/home-layout", "PUT", { config: planned.config, expectedRevision: current.revision })
  );
  if (!res.ok) return homeLayoutSaveError(res, op);
  await appendAdminRouteAudit(sb, req, {
    actorId: adminUserId,
    targetType: "ad:home_banner",
    targetId: bannerId,
    action: op === "undelete" ? "ad.undelete" : "ad.delete",
    // 영구 삭제 = 원본 배너 전체를 before 에 남긴다(백업)
    before: { banner: planned.before as unknown as Record<string, unknown>, revision: current.revision },
    after:
      op === "undelete"
        ? { banner: planned.after as unknown as Record<string, unknown>, reason }
        : { mode: op === "purge" ? "purge" : "soft", ended_first: planned.endsFirst, reason },
  });
  if (op === "undelete") return NextResponse.json({ ok: true, kind: "home_banner", id: bannerId });
  const plan = op === "purge" ? adsConsolePurgePlan() : adsConsoleSoftDeletePlan(planned.endsFirst);
  return NextResponse.json({ ok: true, preview: false, kind: "home_banner", id: bannerId, plan });
}

/** 인트로 소재 오류 → 삭제 계약 오류 */
function introError(error: string, op: ExtraOp): NextResponse {
  if (error === "stale_revision") return adminAdDeleteError("stale_state");
  if (error === "not_found" || error === "already_deleted" || error === "not_deleted") return adminAdDeleteError(error);
  if (error === "active_cannot_delete") return adminAdDeleteError("stale_state");
  return adminAdDeleteError(op === "undelete" ? "undelete_failed" : "delete_failed");
}

async function introCreativeOp(
  req: NextRequest,
  sb: SupabaseClient,
  adminUserId: string,
  creativeId: string,
  reason: string,
  preview: boolean,
  op: ExtraOp
): Promise<NextResponse> {
  // 인트로 소재 쓰기 키 = ads (기존 소재 경로와 같다)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const cur = await sb.from("launch_intro_creatives").select("*").eq("id", creativeId).maybeSingle();
  if (cur.error) {
    console.error("[ads-console extra delete] intro creative read failed", cur.error.message);
    return adminAdDeleteError(op === "undelete" ? "undelete_failed" : "delete_failed");
  }
  const row = (cur.data ?? null) as
    | { id: string; name?: string | null; status?: string | null; updated_at?: string | null; deleted_at?: string | null }
    | null;
  if (!row) return adminAdDeleteError("not_found");
  const deleted = Boolean(row.deleted_at);

  if (preview) {
    if (op === "undelete") return adminAdDeleteError("invalid_json");
    if (op === "purge") {
      if (!deleted) return adminAdDeleteError("not_deleted");
      return NextResponse.json({ ok: true, preview: true, kind: "intro_creative", id: creativeId, plan: adsConsolePurgePlan() });
    }
    if (deleted) return adminAdDeleteError("already_deleted");
    const running = ["active", "paused"].includes(String(row.status ?? "").toLowerCase());
    return NextResponse.json({ ok: true, preview: true, kind: "intro_creative", id: creativeId, plan: adsConsoleSoftDeletePlan(running) });
  }

  if (op === "undelete") {
    const r = await restoreLaunchIntroPoolCreative(sb, creativeId);
    if (!r.ok) return introError(r.error, op);
    await appendAdminRouteAudit(sb, req, {
      actorId: adminUserId,
      targetType: "ad:intro_creative",
      targetId: creativeId,
      action: "ad.undelete",
      before: r.before as unknown as Record<string, unknown>,
      after: { deleted_at: null, status: r.row.status, reason },
    });
    return NextResponse.json({ ok: true, kind: "intro_creative", id: creativeId });
  }
  if (op === "purge") {
    const r = await deleteLaunchIntroPoolCreative(sb, creativeId, { onlyDeleted: true });
    if (!r.ok) return introError(r.error, op);
    await appendAdminRouteAudit(sb, req, {
      actorId: adminUserId,
      targetType: "ad:intro_creative",
      targetId: creativeId,
      action: "ad.delete",
      // 영구 삭제 = 원본 행 전체를 before 에 남긴다(백업)
      before: r.before as unknown as Record<string, unknown>,
      after: { mode: "purge", reason },
    });
    return NextResponse.json({ ok: true, preview: false, kind: "intro_creative", id: creativeId, plan: adsConsolePurgePlan() });
  }
  if (deleted) return adminAdDeleteError("already_deleted");
  const running = ["active", "paused"].includes(String(row.status ?? "").toLowerCase());
  // 삭제 표시 + 종료를 한 문장으로 (읽은 updated_at 일 때만 · 다르면 409 로 멈춘다)
  const r = await softDeleteLaunchIntroPoolCreative(sb, creativeId, String(row.updated_at ?? ""));
  if (!r.ok) return introError(r.error, op);
  await appendAdminRouteAudit(sb, req, {
    actorId: adminUserId,
    targetType: "ad:intro_creative",
    targetId: creativeId,
    action: "ad.delete",
    before: { name: row.name ?? null, status: row.status ?? null, updated_at: row.updated_at ?? null },
    after: { mode: "soft", ended_first: running, status: r.row.status, deleted_at: r.row.deleted_at ?? null, reason },
  });
  return NextResponse.json({ ok: true, preview: false, kind: "intro_creative", id: creativeId, plan: adsConsoleSoftDeletePlan(running) });
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function handleAdsConsoleExtraDelete(
  ...args: Parameters<typeof handleAdsConsoleExtraDeleteWithoutPoolInvalidate>
): ReturnType<typeof handleAdsConsoleExtraDeleteWithoutPoolInvalidate> {
  try {
    return await handleAdsConsoleExtraDeleteWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}
