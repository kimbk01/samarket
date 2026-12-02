/**
 * 광고 조치 한 건 — 하나뿐인 실행 경로 (단건 조치 API · 묶음 조치 API 공용 · 설계 v4 §5-1 「여러 개 한 번에」).
 * 0) 범위판이 `scope` 를 보냈으면 다시 읽은 원장 행의 도메인이 그 범위인지 확인(아니면 403 out_of_scope)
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
import { loadDeliveryAdPaidExtensionEnabled } from "@/lib/stores/advertising/delivery-ad-paid-extension-enabled";
import { ADS_CONSOLE_OUT_OF_SCOPE_ERROR, adsConsoleRowOutOfScope } from "@/lib/admin/ads-console/action-scope";
import type { AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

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
    /** 범위판이 보낸 범위 — 원장 한 건 행(`admin_ads_ledger_row`) 도메인이 다르면 403 out_of_scope (정보 공유 5단계 D1) */
    scope?: AdsConsoleLockedDomain | null;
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
  if (adsConsoleRowOutOfScope(row, ctx.scope)) {
    return NextResponse.json({ ok: false, error: ADS_CONSOLE_OUT_OF_SCOPE_ERROR }, { status: 403 });
  }

  const allowed = adsConsoleActionAllowed(
    {
      ...adsConsoleMatrixInputOf(row),
      ...(action === "extend_paid" ? { paidExtensionEnabled: await loadDeliveryAdPaidExtensionEnabled(sb) } : {}),
    },
    action
  );
  if (!allowed.ok) {
    return NextResponse.json({ ok: false, error: "action_not_allowed", reasonKey: allowed.reasonKey }, { status: 409 });
  }

  /**
   * 광고 감사 2026-12-01: DIPICK 판(lifecycle·updated_at)은 화면이 본 값만 쓴다 — 예전에는 없으면 방금 DB 에서 읽은 값으로 채워
   * 「다른 관리자가 그 사이 바꿈」 검사가 꺼졌다(공통 조치 API 의 DEF-6 와 같은 규칙). 없으면 그 API 가 400 expected_version_required.
   */
  const payload = ctx.payload;

  return dispatchAdsConsoleAction(req, { sb, adminUserId: ctx.adminUserId, row, action, payload });
}
