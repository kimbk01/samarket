import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidateTag, unstable_cache } from "next/cache";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { STORE_PUBLIC_SHARED_CACHE_TAG } from "@/lib/stores/store-public-shared-cache-generation";
import {
  buildHomeFeedCompositionPolicyMeta,
  fetchHomeFeedCompositionRows,
  loadHomeFeedCompositionPolicyMeta,
  type HomeFeedCompositionPolicyMeta,
} from "@/lib/stores/composition/stores-composition-home-feed-meta";

/**
 * 매장 홈 구성 정책·선반 행 공유 캐시 — 공개 콘텐츠 공유 캐시 3단계 (설계 §3-2).
 * 행만 담고 정책·선반 기간 판정은 요청마다(`buildHomeFeedCompositionPolicyMeta`). 60초 · 저장 시 즉시 지움.
 * 실패(요청 밖·DB 오류)면 지금처럼 `sb` 로 직접 읽는다(오류는 캐시 안 함).
 */
export const STORE_HOME_COMPOSITION_SHARED_TAG = "store-home-composition:home";

export async function loadHomeFeedCompositionPolicyMetaShared(
  sb: SupabaseClient
): Promise<HomeFeedCompositionPolicyMeta | null> {
  try {
    const rows = await unstable_cache(
      async () => {
        const svc = tryCreateSupabaseServiceClient();
        if (!svc) throw new Error("no_service_client");
        return fetchHomeFeedCompositionRows(svc);
      },
      ["store-home-composition:v1"],
      { revalidate: 60, tags: [STORE_PUBLIC_SHARED_CACHE_TAG, STORE_HOME_COMPOSITION_SHARED_TAG] }
    )();
    return buildHomeFeedCompositionPolicyMeta(rows.policyRows, rows.shelfRows);
  } catch {
    return loadHomeFeedCompositionPolicyMeta(sb);
  }
}

/** 홈 구성 정책·선반 저장 뒤 */
export function invalidateStoreHomeCompositionSharedCache(): void {
  try {
    revalidateTag(STORE_HOME_COMPOSITION_SHARED_TAG, { expire: 0 });
  } catch {
    /* 요청 밖 — 60초 자연 만료 */
  }
}
