/**
 * 매장 리뷰 · 매장 신고 · 매장 문의 · 메뉴·상품 검수 목록 거름 (DIPICK 어드민 감사 v2 매장-7·8 · Owner 「구현 승인」 2026-12-02).
 *
 * 화면은 `useAdminListQuery` 로 주소에 `status`·`q`·`from`/`to`(필리핀 날짜)·추가 키(평점 `rating`·사유 `reason`·유형 `type`)를 두고,
 * 서버 목록 API 는 같은 값을 이 파일의 해석으로 거른다. 거름 값이 없으면 예전 응답 그대로(다른 호출자 호환).
 * 클라이언트 안전 — 서버 전용 모듈 import 금지 (Supabase 는 타입만).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { manilaDateRangeToUtc } from "@/lib/admin/metrics/manila-period";
import { escapeAdminIlike, sanitizeAdminListSearch } from "@/lib/admin/pagination/parse-admin-list-page";

/** 메뉴·상품 검수 「검수 대기」 탭 = `admin_review_status = pending` (삭제됨 제외). */
export const ADMIN_STORE_PRODUCTS_REVIEW_PENDING_STATUS = "review_pending" as const;

export const ADMIN_STORE_REVIEW_STATUSES = ["visible", "hidden"] as const;
export const ADMIN_STORE_REVIEW_RATINGS = ["5", "4", "3", "2", "1"] as const;

export const ADMIN_STORE_REPORT_STATUSES = ["open", "actioned", "dismissed"] as const;
export const ADMIN_STORE_REPORT_REASONS = ["spam", "fraud", "illegal", "harassment", "misleading", "other"] as const;

/** 재감사 D-9: DB 허용 상태(`store_inquiries_status_check`)와 같게 — escalated(검토 요청) 포함. */
export const ADMIN_STORE_INQUIRY_STATUSES = ["open", "answered", "closed", "escalated"] as const;
export const ADMIN_STORE_INQUIRY_TYPES = ["product", "order", "store", "complaint"] as const;

/** 매장 신고 「조치」 종류 — 조치 = 실제 동작 실행 후 신고 종결 (매장-9). */
export const ADMIN_STORE_REPORT_ACTION_TYPES = ["block_product", "suspend_store", "hide_review"] as const;
export type AdminStoreReportActionType = (typeof ADMIN_STORE_REPORT_ACTION_TYPES)[number];

export function isAdminStoreReportActionType(v: unknown): v is AdminStoreReportActionType {
  return typeof v === "string" && (ADMIN_STORE_REPORT_ACTION_TYPES as readonly string[]).includes(v);
}

/**
 * DIPICK 최종 감사 T-10 — 신고 대상별 허용 조치 (화면 버튼·서버 검사 같은 표).
 * 매장 정지는 매장 신고에만, 상품 차단은 상품 신고에만, 리뷰 숨김은 리뷰 신고에만.
 */
const REPORT_ACTION_TARGET: Record<AdminStoreReportActionType, string> = {
  suspend_store: "store",
  block_product: "product",
  hide_review: "review",
};

export function adminStoreReportActionAllowed(action: AdminStoreReportActionType, targetType: unknown): boolean {
  return REPORT_ACTION_TARGET[action] === String(targetType ?? "");
}

type ParamSource = { get(name: string): string | null };

export type AdminStoreModerationListFilters = {
  /** 허용 목록 안의 값만 (그 외 = 거름 없음) */
  status: string;
  /** 정리된 검색어 (매장 이름·내용) */
  q: string;
  fromIso: string | null;
  toIso: string | null;
  /** 평점·사유·유형 — 허용 목록 안의 값만 */
  extra: string;
};

function pick(raw: string | null, allowed: readonly string[]): string {
  const v = String(raw ?? "").trim();
  return allowed.includes(v) ? v : "";
}

export function parseAdminStoreModerationListFilters(
  sp: ParamSource,
  opts: { statuses: readonly string[]; extraKey?: string; extras?: readonly string[] }
): AdminStoreModerationListFilters {
  const { fromIso, toIso } = manilaDateRangeToUtc(sp.get("from"), sp.get("to"));
  return {
    status: pick(sp.get("status"), opts.statuses),
    q: sanitizeAdminListSearch(sp.get("q")),
    fromIso,
    toIso,
    extra: opts.extraKey && opts.extras ? pick(sp.get(opts.extraKey), opts.extras) : "",
  };
}

/** 검색어와 이름이 맞는 매장 id (최대 200곳). 실패하면 null — 호출부는 내용 검색만 한다. */
export async function adminStoreIdsMatchingName(sb: SupabaseClient, q: string): Promise<string[] | null> {
  if (!q) return [];
  const { data, error } = await sb
    .from("stores")
    .select("id")
    .ilike("store_name", `%${escapeAdminIlike(q)}%`)
    .limit(200);
  if (error) return null;
  return ((data ?? []) as Array<{ id: string }>).map((r) => String(r.id)).filter(Boolean);
}

/**
 * 이름이 맞는 매장 행 (검색용) — `adminStoreIdsMatchingName` 과 같은 조건·상한, 칸만 호출자가 고른다.
 * 매장 문의 목록이 검색에서 받은 이름·사장님 칸을 다시 읽지 않도록 (요청 예산 · 재감사 2026-12-03). 오류면 null.
 */
export async function adminStoresMatchingName<T extends { id: string }>(
  sb: SupabaseClient,
  q: string,
  columns: string
): Promise<T[] | null> {
  if (!q) return [];
  const { data, error } = await sb
    .from("stores")
    .select(columns)
    .ilike("store_name", `%${escapeAdminIlike(q)}%`)
    .limit(200);
  if (error) return null;
  return ((data ?? []) as unknown as T[]).filter((r) => r && r.id);
}

/**
 * PostgREST `or()` 식 — 내용 열 ILIKE + 이름이 맞는 매장 id. 검색어는 `sanitizeAdminListSearch` 로 `,()*"\` 가 빠져 있다.
 */
export function adminStoreModerationSearchOr(q: string, contentColumns: readonly string[], storeIds: readonly string[] | null): string {
  const pattern = `%${escapeAdminIlike(q)}%`;
  const parts = contentColumns.map((c) => `${c}.ilike.${pattern}`);
  if (storeIds && storeIds.length > 0) parts.push(`store_id.in.(${storeIds.join(",")})`);
  return parts.join(",");
}
