import { NextResponse } from "next/server";
import { createRequestId, SAMARKET_REQUEST_ID_HEADER } from "@/lib/http/request-id";
import { loadStoreTaxonomyRows } from "@/lib/stores/load-store-taxonomy-rows";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { loadBrowseScopeCustomerTaxonomyPolicy } from "@/lib/stores/product/stores-browse-scope-customer-meta";
import { STORE_PUBLIC_API_ERROR_CODES } from "@/lib/stores/store-public-api-error-codes";
import { syncStorePublicReadCachesWithSharedGeneration } from "@/lib/stores/store-public-shared-cache-generation";
import {
  loadStoreTaxonomyPublicWithCache,
  StoreTaxonomyDegradedBody,
} from "@/lib/stores/store-taxonomy-public-server-cache";
import {
  loadDeliveryMenuLinkAvailability,
  loadDeliveryMenusPublic,
} from "@/lib/stores/delivery-menus/load-delivery-menus.server";
import type {
  DeliveryMenuLinkAvailability,
  DeliveryMenuPublic,
} from "@/lib/stores/delivery-menus/delivery-menu-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 매장 오너 폼·/stores 홈: 활성 업종 1·2·3차 읽기 전용.
 * 서비스 롤 — 로그인 없이 호출 가능(마스터 데이터만).
 */
export async function GET(request: Request) {
  const headersIn = new Headers(request.headers);
  const requestId = headersIn.get(SAMARKET_REQUEST_ID_HEADER)?.trim() || createRequestId();
  const jsonHeaders = { [SAMARKET_REQUEST_ID_HEADER]: requestId };

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json(
      {
        ok: true,
        categories: [],
        topics: [],
        subtopics: [],
        meta: {
          source: "supabase_unconfigured" as const,
          store_topics_table: "unknown" as const,
          store_subtopics_table: "unknown" as const,
          category_count: 0,
          topic_count: 0,
          subtopic_count: 0,
        },
      },
      { headers: jsonHeaders }
    );
  }

  try {
    /** v4 PERF-15 — 인스턴스 메모리 캐시 (세대 동기화 후 조회, 미스 시 single-flight 1회) */
    await syncStorePublicReadCachesWithSharedGeneration();
    const body = await loadStoreTaxonomyPublicWithCache(async () => {
      /** S24 — 메뉴 연결 대상 데이터 유무(상품권·이벤트)를 업종 조회와 병렬로. 실패 = 값 없음(보임) + 10초 캐시(D16). */
      const linkAvailabilityPromise = loadDeliveryMenuLinkAvailability(sb).catch((e: unknown) => {
        console.error("[GET /api/stores/taxonomy] delivery menu link availability", e);
        return { availability: {} as DeliveryMenuLinkAvailability, failed: true };
      });
      const loaded = await loadStoreTaxonomyRows(sb, { activeOnly: true });
      /** P-01·P-02 — 업종 노출 정책(숨김·표시명)을 고객 탭·칩·헤더용으로 부가 (오너 폼은 무시, 원본 목록 불변). 정책 조회 실패 = 부가 없음. */
      let scopePolicyFailed = false;
      const scopePolicy = await loadBrowseScopeCustomerTaxonomyPolicy(sb, loaded.categories, loaded.topics).catch(
        (e: unknown) => {
          console.error("[GET /api/stores/taxonomy] browse scope policy", e);
          scopePolicyFailed = true;
          return { hiddenScopeKeys: [] as string[], displayTitles: {} };
        }
      );
      /**
       * 고객 「메뉴」(업종과 분리). 같은 캐시·같은 PTR 재조회 경로로 내려간다.
       * 조회 실패 = 빈 배열 + 캐시 안 함 → 고객 화면은 기존 업종 그대로 (복구 스위치).
       */
      let menusFailed = false;
      const linkAvailability = await linkAvailabilityPromise;
      const deliveryMenus: DeliveryMenuPublic[] = await loadDeliveryMenusPublic(sb, {
        linkAvailability: linkAvailability.availability,
      }).catch((e: unknown) => {
        console.error("[GET /api/stores/taxonomy] delivery menus", e);
        menusFailed = true;
        return [];
      });
      const out = {
        ok: true as const,
        deliveryMenus,
        /** S24 — 어드민 배달 메뉴 화면 「앱에 안 나옴(데이터 없음)」 표시용 (대상별 true/false) */
        deliveryMenuLinkAvailability: linkAvailability.availability,
        categories: loaded.categories,
        topics: loaded.topics,
        subtopics: loaded.subtopics,
        browseHiddenScopeKeys: scopePolicy.hiddenScopeKeys,
        browseScopeDisplayTitles: scopePolicy.displayTitles,
        meta: {
          source: "supabase" as const,
          store_topics_table: "ok" as const,
          store_subtopics_table: loaded.subtopicsTableMissing ? ("missing" as const) : ("ok" as const),
          category_count: loaded.categories.length,
          topic_count: loaded.topics.length,
          subtopic_count: loaded.subtopics.length,
        },
      };
      /**
       * 부분 실패 본문(정책·메뉴·메뉴 가용성)은 10초만 캐시 — 실패가 이어질 때 요청마다 재조회하지 않고,
       * 숨김 업종 노출 등 고착은 10초 안에 풀린다 (디픽 감사 D16). 성공 본문은 60초.
       */
      if (scopePolicyFailed || menusFailed || linkAvailability.failed) return new StoreTaxonomyDegradedBody(out);
      return out;
    });
    return NextResponse.json(body, { headers: jsonHeaders });
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown";
    const missingTopics = /store_topics|42P01/i.test(message);
    console.error("[GET /api/stores/taxonomy]", e);
    if (missingTopics) {
      return NextResponse.json(
        {
          ok: true,
          categories: [],
          topics: [],
          subtopics: [],
          meta: {
            source: "supabase" as const,
            store_topics_table: "missing" as const,
            store_subtopics_table: "unknown" as const,
            category_count: 0,
            topic_count: 0,
            subtopic_count: 0,
          },
        },
        { headers: jsonHeaders }
      );
    }
    return NextResponse.json(
      { ok: false, error: STORE_PUBLIC_API_ERROR_CODES.taxonomy, categories: [], topics: [], subtopics: [] },
      { status: 500, headers: jsonHeaders }
    );
  }
}
