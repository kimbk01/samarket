/**
 * 승인 대기 읽기 (설계 plan.html v3 §4 「승인 대기」) — 광고 현황 숫자와 승인 대기 화면이 같은 읽기·같은 판정을 쓴다.
 * - 행 = 통합 목록 읽기(`loadAdsConsoleRows`, 진행 중 행) + 검토 요청된 운영 팝업/당겨서 새로고침 표시(`applyPopupReviewPending`)
 * - 판정 = `isAdsConsoleAwaitingApproval` (action-matrix)
 * - 배달 광고 판(lifecycle_status·updated_at) = 공통 조치 API 의 동시 처리 보호 값 (상세 화면 item API 와 같은 칸)
 * 읽기 전용.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdsConsoleRows } from "@/lib/admin/ads-console/server/load-ads-console";
import { applyPopupReviewPending, type AdsConsoleRowWithSource } from "@/lib/admin/ads-console/list-model";
import { isAdsConsoleAwaitingApproval } from "@/lib/admin/ads-console/action-matrix";
import { approvalVersionKey, type ApprovalVersion } from "@/lib/admin/ads-console/c2/approval-rows";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";

/**
 * 운영자가 만든 팝업·당겨서 새로고침 중 검토 요청(pending_review) 상태 캠페인 id.
 * 원장 SQL 과 같은 조건: 매장·신청 연결 없음(admin_direct) ∧ status 또는 approval_status = pending_review ∧ 삭제 안 됨.
 */
export async function loadPopupReviewIds(sb: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .select("id")
    .is("owner_store_id", null)
    .is("owner_request_id", null)
    .is("deleted_at", null)
    .or("status.eq.pending_review,approval_status.eq.pending_review")
    .limit(500);
  // 광고 감사 2026-12-01: 읽기 실패를 빈 집합으로 삼키면 검토 요청 팝업이 승인 대기·광고 현황 숫자에서 말없이 빠진다 —
  // 오류를 올려 화면이 공통 오류(다시 시도)를 보이게 한다(호출하는 라우트는 모두 try/catch → read_failed)
  if (error) {
    console.error("[ads-console] popup review read failed", error.message);
    throw new Error("popup_review_read_failed");
  }
  return new Set(((data ?? []) as Array<{ id?: unknown }>).map((r) => String(r.id ?? "")).filter(Boolean));
}

/** 배달 광고 판 (승인 대기 행만 · 표마다 1번) */
export async function loadDeliveryVersions(
  sb: SupabaseClient,
  rows: readonly AdsConsoleRowWithSource[]
): Promise<Map<string, ApprovalVersion>> {
  const out = new Map<string, ApprovalVersion>();
  const groups: Array<{ kind: "delivery_banner" | "delivery_sponsored"; table: string }> = [
    { kind: "delivery_banner", table: STORE_BANNER_AD_CAMPAIGN_TABLE },
    { kind: "delivery_sponsored", table: STORE_PAID_AD_CAMPAIGN_TABLE },
  ];
  await Promise.all(
    groups.map(async ({ kind, table }) => {
      const ids = rows.filter((r) => r.kind === kind).map((r) => r.id);
      if (!ids.length) return;
      const { data, error } = await sb.from(table).select("id, lifecycle_status, updated_at").in("id", ids);
      if (error) {
        console.error("[ads-console] delivery version read failed", error.message);
        return;
      }
      for (const v of (data ?? []) as Array<{ id?: string; lifecycle_status?: string; updated_at?: string }>) {
        if (v.id && v.lifecycle_status && v.updated_at) {
          out.set(approvalVersionKey(kind, String(v.id)), { lifecycle: v.lifecycle_status, updatedAt: v.updated_at });
        }
      }
    })
  );
  return out;
}

/** 진행 중 행 + 검토 요청 표시 (광고 현황 · 승인 대기 공용) */
export async function loadActiveAdsConsoleRows(
  sb: SupabaseClient,
  opts: { sinceIso: string; language: "ko" | "en"; domain?: AdsConsoleRowWithSource["domain"] | null }
) {
  const [loaded, reviewIds] = await Promise.all([
    loadAdsConsoleRows(sb, { domain: opts.domain ?? null }, { activeOrSinceIso: opts.sinceIso, language: opts.language }),
    loadPopupReviewIds(sb),
  ]);
  return { ...loaded, rows: applyPopupReviewPending(loaded.rows, reviewIds) };
}

/**
 * 승인 대기 행 + 판 — 진행 중 전체(상한 1,000건)를 읽고 거르는 대신 승인 종류의 승인 대기 후보 행만 읽는다
 * (`loadAdsConsoleRows` approvalQueue · 원장 승인 대기 탭 + 운영 팝업·당겨서 새로고침 초안) → 진행 중 광고가 많아도 잘리지 않는다.
 * 그래도 상한을 넘으면 `truncated` 를 그대로 넘겨 화면이 공통 안내를 보인다.
 */
export async function loadApprovalQueue(sb: SupabaseClient, language: "ko" | "en") {
  const [loadedRaw, reviewIds] = await Promise.all([
    loadAdsConsoleRows(sb, {}, { language, approvalQueue: true }),
    loadPopupReviewIds(sb),
  ]);
  const loaded = { ...loadedRaw, rows: applyPopupReviewPending(loadedRaw.rows, reviewIds) };
  const pending = loaded.rows.filter((r) => isAdsConsoleAwaitingApproval(r));
  const versions = await loadDeliveryVersions(sb, pending);
  return { rows: pending, versions, truncated: loaded.truncated };
}

/**
 * 상세·조치 한 건용 — 검토 요청된 운영 팝업·당겨서 새로고침이면 승인 대기로 (목록·승인 대기와 같은 판정).
 * item·action route 가 `loadAdsConsoleRow` 결과에 이 함수를 한 번 걸면 상세 버튼·조치 허용이 승인 대기 화면과 같아진다.
 */
export async function markPopupReviewRow<T extends AdsConsoleRowWithSource>(sb: SupabaseClient, row: T): Promise<T> {
  if ((row.kind !== "popup_admin" && row.kind !== "ptr") || row.status !== "draft") return row;
  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .select("id")
    .eq("id", row.id)
    .is("owner_store_id", null)
    .is("owner_request_id", null)
    .is("deleted_at", null)
    .or("status.eq.pending_review,approval_status.eq.pending_review")
    .maybeSingle();
  if (error || !data) return row;
  return { ...row, status: "pending" };
}
