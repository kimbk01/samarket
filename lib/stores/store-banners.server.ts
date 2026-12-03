/**
 * 매장 배너(`store_banners`) 공용 서버 본문 — 사장님 route(`/api/me/stores/[storeId]/banners*`)와
 * 관리자 route(`/api/admin/stores/[id]/banners`, 어드민 감사 5단계 G1)가 같은 조회·삭제·노출 변경·캐시 무효화를 쓴다.
 * 권한 판정·응답 모양은 호출부 책임 (사장님 = 매장 소유, 관리자 = business 키·사유·감사).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { filterStoreOwnedImageUrls } from "@/lib/stores/store-owned-image-urls";
import { revalidateStoreConsumerPathsBySlug } from "@/lib/stores/revalidate-store-consumer-paths";
import { bumpStorePublicSharedCacheGeneration } from "@/lib/stores/store-public-shared-cache-generation";
import { removeCanonicalImagesFromPublicUrls } from "@/lib/media/canonical-image-lifecycle.server";

/** 목록 칸 — 사장님 GET 응답 모양 그대로 (관리자 GET 도 같은 칸). */
export const STORE_BANNER_LIST_SELECT =
  "id, image_url, title, description, link_type, link_target_id, start_at, end_at, is_active, sort_order, created_at, updated_at";

export type StoreBannerListResult =
  | { ok: true; banners: Record<string, unknown>[]; migrationPending: boolean }
  | { ok: false; error: { message: string; code?: string } };

export async function listStoreBanners(sb: SupabaseClient, storeId: string): Promise<StoreBannerListResult> {
  const { data, error } = await sb
    .from("store_banners")
    .select(STORE_BANNER_LIST_SELECT)
    .eq("store_id", storeId)
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true });
  if (error) {
    if (/does not exist|schema cache/i.test(String(error.message))) {
      return { ok: true, banners: [], migrationPending: true };
    }
    return { ok: false, error };
  }
  return { ok: true, banners: (data ?? []) as Record<string, unknown>[], migrationPending: false };
}

export async function resolveStoreSlugForBannerNotice(sb: SupabaseClient, storeId: string): Promise<string | null> {
  const { data } = await sb.from("stores").select("slug").eq("id", storeId).maybeSingle();
  const s = data && typeof (data as { slug?: string }).slug === "string" ? (data as { slug: string }).slug.trim() : "";
  return s || null;
}

/**
 * 배너·공지 쓰기 뒤 고객 매장 화면 캐시 무효화 — 경로 재검증 + 공유 캐시 세대 bump (OPS-02).
 * 사장님 route 가 하던 그대로. 관리자 route 도 같은 함수를 부른다.
 */
export async function afterStoreBannerOrNoticeWrite(
  sb: SupabaseClient,
  storeId: string,
  reason: string,
  /** 이미 아는 매장 주소 (삭제 본문이 행 조회에 같이 받음) — `undefined` 면 조회 1회 */
  knownSlug?: string | null
): Promise<void> {
  const slug = knownSlug !== undefined ? knownSlug : await resolveStoreSlugForBannerNotice(sb, storeId);
  if (slug) revalidateStoreConsumerPathsBySlug(slug);
  bumpStorePublicSharedCacheGeneration(reason);
}

export type StoreBannerWriteResult =
  | {
      ok: true;
      before: Record<string, unknown>;
      /** 행 조회에 같이 받은 매장 주소 (`undefined` = 모름 → 캐시 무효화가 조회) */
      slug?: string | null;
    }
  | { ok: false; status: number; error: string; cause?: unknown };

/**
 * 행 조회에 끼워 받은 매장(`stores(slug)` — store_banners·store_notices.store_id → stores.id FK) 칸을 떼어 낸다.
 * 칸이 없으면(끼워 받기를 못 한 응답) `undefined` → 캐시 무효화가 예전처럼 매장 주소를 조회한다.
 */
export function splitEmbeddedStoreSlug(row: Record<string, unknown>): { rest: Record<string, unknown>; slug: string | null | undefined } {
  if (!("stores" in row)) return { rest: row, slug: undefined };
  const { stores, ...rest } = row;
  const one = Array.isArray(stores) ? stores[0] : stores;
  const raw = one && typeof one === "object" ? (one as { slug?: unknown }).slug : null;
  const slug = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  return { rest, slug };
}

/** 노출 켜기·끄기 (`is_active`) — 이 매장의 배너만. 관리자 「숨김」·「다시 보이기」. */
export async function setStoreBannerActive(
  sb: SupabaseClient,
  input: { storeId: string; bannerId: string; isActive: boolean }
): Promise<StoreBannerWriteResult> {
  const { data: existing, error: findErr } = await sb
    .from("store_banners")
    .select("id, is_active, title")
    .eq("id", input.bannerId)
    .eq("store_id", input.storeId)
    .maybeSingle();
  if (findErr || !existing) return { ok: false, status: 404, error: "not_found" };
  const { error: upErr } = await sb
    .from("store_banners")
    .update({ is_active: input.isActive })
    .eq("id", input.bannerId)
    .eq("store_id", input.storeId);
  if (upErr) return { ok: false, status: 500, error: "save_failed", cause: upErr };
  return { ok: true, before: existing as Record<string, unknown> };
}

/**
 * 영구 삭제 + 이 매장 업로드 폴더 이미지 정리 (사장님 DELETE 본문 그대로).
 * 행 조회가 실패하면 지우지 않고 500 `lookup_failed` (재감사 2026-12-03 — 예전 사장님 route 는 조회 실패에도 삭제를 실행해
 * 사진 주소를 잃고 저장소에 사진만 남았다. 관리자 route 는 감사 기록 before 도 비었다). 다시 누르면 안전하게 재시도된다.
 * 행 조회에 매장 주소(`stores(slug)`)를 같이 받아 캐시 무효화의 매장 조회 1회를 줄인다 (요청 예산 6).
 */
export async function deleteStoreBannerWithImage(
  sb: SupabaseClient,
  input: { storeId: string; bannerId: string; context: string }
): Promise<StoreBannerWriteResult> {
  const { data: found, error: findErr } = await sb
    .from("store_banners")
    .select("id, image_url, title, is_active, stores(slug)")
    .eq("id", input.bannerId)
    .eq("store_id", input.storeId)
    .maybeSingle();
  if (findErr) return { ok: false, status: 500, error: "lookup_failed", cause: findErr };
  // 없는 행(이미 지워짐·다른 매장 배너) — 지우지 않고 404. 사장님 route 는 예전처럼 성공으로 응답한다.
  if (!found) return { ok: false, status: 404, error: "not_found" };
  const { rest: row, slug } = splitEmbeddedStoreSlug(found as Record<string, unknown>);

  const { error: delErr } = await sb
    .from("store_banners")
    .delete()
    .eq("id", input.bannerId)
    .eq("store_id", input.storeId);
  if (delErr) return { ok: false, status: 500, error: "delete_failed", cause: delErr };

  const imageUrl = (row as { image_url?: string } | null)?.image_url;
  const ownedImageUrls = filterStoreOwnedImageUrls(input.storeId, [imageUrl]);
  if (ownedImageUrls.length > 0) {
    const removal = await removeCanonicalImagesFromPublicUrls({
      sb,
      urls: ownedImageUrls,
      context: input.context,
    });
    if (removal.failed.length > 0) {
      console.error("[DELETE store_banners] storage cleanup partial failure", removal.failed);
    }
  }
  return { ok: true, before: row, slug };
}
