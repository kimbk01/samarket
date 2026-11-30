import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadAdsConsoleRow } from "@/lib/admin/ads-console/server/load-ads-console";
import { markPopupReviewRow } from "@/lib/admin/ads-console/server/approval-queue";
import {
  dispatchAdsConsoleAction,
  type AdsConsoleActionPayload,
} from "@/lib/admin/ads-console/server/dispatch-ads-console-action";
import { adsConsoleActionAllowed } from "@/lib/admin/ads-console/action-matrix";
import { adsConsoleCopyHref, adsConsoleEditHref } from "@/lib/admin/ads-console/kinds";
import { isAdsConsoleApiAction, isAdsConsoleKind, type AdsConsoleKind } from "@/lib/admin/ads-console/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * 배달 광고·매장 팝업 쓰기 = business 키 — 아래 기존 처리기가 계열별로 강제한다(이중 게이트 금지 · 공통 조치 API 와 같다).
 * 그 밖의 광고 쓰기 = ads 키 (여기서 먼저 확인).
 */
function needsAdsGate(kind: AdsConsoleKind): boolean {
  return kind !== "delivery_banner" && kind !== "delivery_sponsored" && kind !== "popup_owner";
}

/**
 * POST /api/admin/ads-console/action — body { kind, id, action, payload } (impl-spec §3).
 * action ∈ approve·reject·request_changes·start·pause·resume·end·sanction_end·extend_free·extend_paid·copy·delete·undelete·preview_end.
 * 1) 지금 DB 상태로 버튼 판정 표(`action-matrix.ts`)를 다시 돌려 흐린 조치는 409 로 거부
 * 2) 기존 처리 함수로만 보낸다(`dispatch-ads-console-action.ts`) — 돈 계산·사유·감사는 그 함수들 그대로.
 */
export async function POST(req: NextRequest) {
  const body = (await req.clone().json().catch(() => null)) as {
    kind?: unknown;
    id?: unknown;
    action?: unknown;
    payload?: AdsConsoleActionPayload;
  } | null;
  const kind = body?.kind;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const action = body?.action;
  if (!isAdsConsoleKind(kind) || !ID_RE.test(id) || !isAdsConsoleApiAction(action)) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  let adminUserId: string;
  if (needsAdsGate(kind)) {
    const gate = await requireAdminPermission("ads");
    if (!gate.ok) return gate.response;
    adminUserId = gate.actor.userId;
  } else {
    const gate = await requireAdminApiUser();
    if (!gate.ok) return gate.response;
    adminUserId = gate.userId;
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  let row;
  try {
    row = await loadAdsConsoleRow(sb, kind, id);
    // 검토 요청된 운영 팝업·당겨서 새로고침 = 승인 대기 (원장 SQL 은 초안으로 내보냄 — 승인 대기 목록과 같은 판정)
    if (row) row = await markPopupReviewRow(sb, row);
  } catch (e) {
    console.error("[ads-console action] read", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "read_failed" }, { status: 500 });
  }
  if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const allowed = adsConsoleActionAllowed(
    {
      kind,
      status: row.status,
      advertiserClass: row.advertiserClass,
      payStatus: row.payStatus,
      deleteKind: row.deleteKind,
      pausedBy: row.pausedBy,
      editHref: adsConsoleEditHref({
        kind,
        id,
        family: row.family,
        linkedRequestId: row.linkedRequestId,
        linkedCampaignId: row.linkedCampaignId,
        advertiserId: row.advertiserId,
      }),
      copyHref: adsConsoleCopyHref(kind, id, row.domain),
      family: row.family,
    },
    action
  );
  if (!allowed.ok) {
    return NextResponse.json({ ok: false, error: "action_not_allowed", reasonKey: allowed.reasonKey }, { status: 409 });
  }

  return dispatchAdsConsoleAction(req, {
    sb,
    adminUserId,
    row,
    action,
    payload: (body?.payload ?? {}) as AdsConsoleActionPayload,
  });
}
