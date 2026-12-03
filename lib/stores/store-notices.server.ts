/**
 * 고객용 매장 공지(`store_notices`) 공용 서버 본문 — 사장님 route(`/api/me/stores/[storeId]/notices*`)와
 * 관리자 route(`/api/admin/stores/[id]/notices`, 어드민 감사 5단계 G1)가 같은 조회·삭제·노출 변경을 쓴다.
 * 테이블 부재는 빈 목록 성공으로 위장하지 않는다(OPS-01) — 호출부가 503 `store_notices_unavailable`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { filterStoreOwnedImageUrls } from "@/lib/stores/store-owned-image-urls";
import { parseNoticeImages } from "@/lib/stores/store-banners-notices-public";
import { isStoreNoticesTableMissingError } from "@/lib/stores/store-notices-availability";
import { splitEmbeddedStoreSlug } from "@/lib/stores/store-banners.server";
import {
  collectCanonicalImagePublicUrls,
  removeCanonicalImagesFromPublicUrls,
} from "@/lib/media/canonical-image-lifecycle.server";

/** 목록 칸 — 사장님 GET 응답 모양 그대로. */
export const STORE_NOTICE_LIST_SELECT =
  "id, title, body, images_json, placement, start_at, end_at, is_active, sort_order, created_at, updated_at";

export type StoreNoticeListResult =
  | { ok: true; notices: Record<string, unknown>[] }
  | { ok: false; unavailable: true; error: { message: string; code?: string } }
  | { ok: false; unavailable: false; error: { message: string; code?: string } };

export async function listStoreNotices(sb: SupabaseClient, storeId: string): Promise<StoreNoticeListResult> {
  const { data, error } = await sb
    .from("store_notices")
    .select(STORE_NOTICE_LIST_SELECT)
    .eq("store_id", storeId)
    .order("placement", { ascending: true })
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true });
  if (error) {
    return { ok: false, unavailable: isStoreNoticesTableMissingError(error), error };
  }
  return { ok: true, notices: (data ?? []) as Record<string, unknown>[] };
}

export type StoreNoticeWriteResult =
  | { ok: true; before: Record<string, unknown>; slug?: string | null }
  | { ok: false; status: number; error: string; unavailable?: boolean; cause?: unknown };

/** 노출 켜기·끄기 (`is_active`) — 이 매장의 공지만. 관리자 「숨김」·「다시 보이기」. */
export async function setStoreNoticeActive(
  sb: SupabaseClient,
  input: { storeId: string; noticeId: string; isActive: boolean }
): Promise<StoreNoticeWriteResult> {
  const { data: existing, error: findErr } = await sb
    .from("store_notices")
    .select("id, is_active, title")
    .eq("id", input.noticeId)
    .eq("store_id", input.storeId)
    .maybeSingle();
  if (isStoreNoticesTableMissingError(findErr)) {
    return { ok: false, status: 503, error: "store_notices_unavailable", unavailable: true };
  }
  if (findErr || !existing) return { ok: false, status: 404, error: "not_found" };
  const { error: upErr } = await sb
    .from("store_notices")
    .update({ is_active: input.isActive })
    .eq("id", input.noticeId)
    .eq("store_id", input.storeId);
  if (upErr) return { ok: false, status: 500, error: "save_failed", cause: upErr };
  return { ok: true, before: existing as Record<string, unknown> };
}

/**
 * 영구 삭제 + 이 매장 업로드 폴더 공지 사진 정리 (사장님 DELETE 본문 그대로).
 * 행 조회가 실패하면(테이블 없음 = 503 제외) 지우지 않고 500 `lookup_failed` — 배너와 같은 이유(재감사 2026-12-03).
 * 행 조회에 매장 주소(`stores(slug)`)를 같이 받아 캐시 무효화의 매장 조회 1회를 줄인다.
 */
export async function deleteStoreNoticeWithImages(
  sb: SupabaseClient,
  input: { storeId: string; noticeId: string; context: string }
): Promise<StoreNoticeWriteResult> {
  const { data: found, error: rowErr } = await sb
    .from("store_notices")
    .select("id, images_json, title, is_active, stores(slug)")
    .eq("id", input.noticeId)
    .eq("store_id", input.storeId)
    .maybeSingle();
  if (isStoreNoticesTableMissingError(rowErr)) {
    return { ok: false, status: 503, error: "store_notices_unavailable", unavailable: true };
  }
  if (rowErr) return { ok: false, status: 500, error: "lookup_failed", cause: rowErr };
  // 없는 행(이미 지워짐·다른 매장 공지) — 지우지 않고 404. 사장님 route 는 예전처럼 성공으로 응답한다.
  if (!found) return { ok: false, status: 404, error: "not_found" };
  const { rest: row, slug } = splitEmbeddedStoreSlug(found as Record<string, unknown>);

  const { error: delErr } = await sb
    .from("store_notices")
    .delete()
    .eq("id", input.noticeId)
    .eq("store_id", input.storeId);
  if (delErr) return { ok: false, status: 500, error: "delete_failed", cause: delErr };

  const urls = filterStoreOwnedImageUrls(
    input.storeId,
    collectCanonicalImagePublicUrls(parseNoticeImages((row as { images_json?: unknown } | null)?.images_json))
  );
  if (urls.length > 0) {
    const removal = await removeCanonicalImagesFromPublicUrls({ sb, urls, context: input.context });
    if (removal.failed.length > 0) {
      console.error("[DELETE store_notices] storage cleanup partial failure", removal.failed);
    }
  }
  const before = { ...row };
  delete before.images_json;
  return { ok: true, before, slug };
}
