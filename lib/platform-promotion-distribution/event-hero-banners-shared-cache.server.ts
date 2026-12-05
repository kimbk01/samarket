import "server-only";
import { revalidateTag, unstable_cache } from "next/cache";
import {
  loadActiveEventHeroBannersAll,
  type ActiveEventHeroBannersAll,
} from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

/**
 * 이벤트 히어로 배너 — 서버 공유 기억 (2026-12-05 재감사 D8 · Owner 「다음 부분으로 이어 가자」).
 *
 * 운영(12-04 16:00 ~ 12-05 12:00 UTC): `platform_promotion_distributions` 760번 — 배너 API 는 기억 없이 매번,
 * 허브 묶음은 60초마다 두 위치를 따로(같은 쿼리 2번) 읽었다. 값은 관리자 저장·이벤트 시작/종료 때만 바뀐다.
 *
 * - 두 위치를 한 번에 읽어 기억한다(배포 표 1번 + 이벤트 표 1번).
 * - 저장 지점이 `invalidateEventHeroBannersSharedCache()` → 다음 요청부터 새 값.
 * - 안전망 300초: 저장 지점 밖(DB 함수·제재 처리 등)에서 바뀐 경우 최대 5분.
 * - 값에 `nextChangeAt`(이벤트 시작·종료) — 그 시각이 지난 값은 쓰지 않고 다시 읽는다(시작·종료 반영이 늦어지지 않음).
 * - 읽기 실패는 기억하지 않는다. 공유 기억이 실패하면(요청 밖·시험) 지금처럼 직접 읽는다.
 * - 주의: 다른 `unstable_cache` 안에서 부르면 Next 가 안쪽 기억을 건너뛴다(unstable-cache.js 「nested … bypass cache」) — 바깥 기억으로 감싸지 말 것.
 */
export const EVENT_HERO_BANNERS_SHARED_TAG = "event-hero-banners";
export const EVENT_HERO_BANNERS_SHARED_REVALIDATE_SEC = 300;

type SharedValue = ActiveEventHeroBannersAll & { fetchedAt: number };

async function readDirect(nowMs: number): Promise<ActiveEventHeroBannersAll> {
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) throw new Error("service_unavailable");
  return loadActiveEventHeroBannersAll(sb, nowMs);
}

let sharedLoader: (() => Promise<SharedValue>) | null = null;
function getSharedLoader(): () => Promise<SharedValue> {
  if (!sharedLoader) {
    sharedLoader = unstable_cache(
      async (): Promise<SharedValue> => {
        const now = Date.now();
        return { ...(await readDirect(now)), fetchedAt: now };
      },
      ["event-hero-banners-shared:v1"],
      { revalidate: EVENT_HERO_BANNERS_SHARED_REVALIDATE_SEC, tags: [EVENT_HERO_BANNERS_SHARED_TAG] }
    );
  }
  return sharedLoader;
}

/** 공유 값이 지금 쓸 수 있는지 — 시작·종료 시각이 지났거나 받은 지 안전망보다 오래면 쓰지 않는다 */
export function isEventHeroBannersSharedValueUsable(value: SharedValue, nowMs: number): boolean {
  if (!value || typeof value !== "object" || !value.byPlacement) return false;
  if (!Number.isFinite(value.fetchedAt) || nowMs - value.fetchedAt > EVENT_HERO_BANNERS_SHARED_REVALIDATE_SEC * 1000) {
    return false;
  }
  if (value.nextChangeAt) {
    const t = Date.parse(value.nextChangeAt);
    if (Number.isFinite(t) && t <= nowMs) return false;
  }
  return true;
}

/** 배너 두 위치 — 공유 기억 우선, 못 쓰면 직접 읽기(실패는 던짐) */
export async function loadActiveEventHeroBannersShared(nowMs: number = Date.now()): Promise<ActiveEventHeroBannersAll> {
  let shared: SharedValue | null = null;
  try {
    shared = await getSharedLoader()();
  } catch {
    shared = null;
  }
  if (shared && isEventHeroBannersSharedValueUsable(shared, nowMs)) {
    return { byPlacement: shared.byPlacement, nextChangeAt: shared.nextChangeAt };
  }
  if (shared) invalidateEventHeroBannersSharedCache();
  return readDirect(nowMs);
}

/** 배너·이벤트 저장 성공 뒤 호출. 요청 밖이면 안전망(300초)으로 끝난다. */
export function invalidateEventHeroBannersSharedCache(): void {
  try {
    revalidateTag(EVENT_HERO_BANNERS_SHARED_TAG, { expire: 0 });
  } catch {
    /* 요청 밖 — 자연 만료 */
  }
}

/** 시험 전용 */
export function resetEventHeroBannersSharedCacheForTests(): void {
  sharedLoader = null;
}
