/**
 * 광고 조치 한 건 — 하나뿐인 실행 경로 (단건 조치 API · 묶음 조치 API 공용 · 설계 v4 §5-1 「여러 개 한 번에」).
 * 1) 지금 DB 상태로 행을 다시 읽고(검토 요청 팝업 = 승인 대기) 판정 표(`action-matrix.ts`)로 흐린 조치는 409 로 거부
 * 2) 배달 광고 동시 처리 보호 판(lifecycle·updated_at)을 안 보냈으면(목록·묶음) 방금 읽은 판을 쓴다
 * 3) 기존 처리 함수로만 보낸다(`dispatch-ads-console-action.ts`) — 돈 계산·사유·감사는 그 함수들 그대로.
 */
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdsConsoleRow } from "@/lib/admin/ads-console/server/load-ads-console";
import { markPopupReviewRow } from "@/lib/admin/ads-console/server/approval-queue";
import {
  dispatchAdsConsoleAction,
  type AdsConsoleActionPayload,
} from "@/lib/admin/ads-console/server/dispatch-ads-console-action";
import { adsConsoleActionAllowed, adsConsoleMatrixInputOf } from "@/lib/admin/ads-console/action-matrix";
import type { AdsConsoleApiAction, AdsConsoleKind } from "@/lib/admin/ads-console/types";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";

/**
 * 배달 광고·매장 팝업 쓰기 = business 키 — 기존 처리기가 계열별로 강제한다(이중 게이트 금지 · 공통 조치 API 와 같다).
 * 그 밖의 광고 쓰기 = ads 키 (조치 API 가 먼저 확인).
 */
export function adsConsoleNeedsAdsGate(kind: AdsConsoleKind): boolean {
  return kind !== "delivery_banner" && kind !== "delivery_sponsored" && kind !== "popup_owner";
}

export async function runAdsConsoleAction(
  req: NextRequest,
  ctx: {
    sb: SupabaseClient;
    adminUserId: string;
    kind: AdsConsoleKind;
    id: string;
    action: AdsConsoleApiAction;
    payload: AdsConsoleActionPayload;
  }
): Promise<NextResponse> {
  const { sb, kind, id, action } = ctx;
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

  const allowed = adsConsoleActionAllowed(adsConsoleMatrixInputOf(row), action);
  if (!allowed.ok) {
    return NextResponse.json({ ok: false, error: "action_not_allowed", reasonKey: allowed.reasonKey }, { status: 409 });
  }

  let payload = ctx.payload;
  if ((kind === "delivery_banner" || kind === "delivery_sponsored") && (!payload.expectedLifecycle || !payload.expectedUpdatedAt)) {
    const table = kind === "delivery_banner" ? STORE_BANNER_AD_CAMPAIGN_TABLE : STORE_PAID_AD_CAMPAIGN_TABLE;
    const { data, error } = await sb.from(table).select("lifecycle_status, updated_at").eq("id", id).maybeSingle();
    if (error) {
      console.error("[ads-console action] delivery version read", error.message);
      return NextResponse.json({ ok: false, error: "read_failed" }, { status: 500 });
    }
    const v = (data ?? null) as { lifecycle_status?: string; updated_at?: string } | null;
    if (v?.lifecycle_status && v.updated_at) {
      payload = { ...payload, expectedLifecycle: v.lifecycle_status, expectedUpdatedAt: v.updated_at };
    }
  }

  return dispatchAdsConsoleAction(req, { sb, adminUserId: ctx.adminUserId, row, action, payload });
}
