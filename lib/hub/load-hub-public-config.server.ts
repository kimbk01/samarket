import "server-only";
import { revalidateTag, unstable_cache } from "next/cache";
import { hasRequiredOAuthKeys, sortAuthProviders } from "@/lib/auth/auth-providers";
import { loadAuthProviderRows } from "@/lib/auth/auth-provider-store";
import { loadAuthLoginSettings } from "@/lib/auth/login-settings";
import { getPhilifeShowNeighborOnlyFilterServer } from "@/lib/community-feed/philife-neighborhood-section";
import { loadDeliveryLaunchSettingsCached } from "@/lib/delivery/launch/delivery-launch-settings.server";
import { toDeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import { loadHomeLayoutServerCachedStrict } from "@/lib/home/load-home-layout-server";
import type { HubPublicConfig } from "@/lib/hub/hub-public-config-contract";
import { loadActiveEventHeroBannersShared } from "@/lib/platform-promotion-distribution/event-hero-banners-shared-cache.server";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

/**
 * 허브 첫 화면 자리용 공개 설정 묶음 (남은 위험 설계 판 2 §7-1-2).
 *
 * - 홈 구성·배달 오픈 상태는 이미 있는 서버 캐시(어드민 저장 시 태그 만료)를 그대로 쓴다.
 * - 이벤트 배너·관심이웃 띠는 각자의 서버 공유 기억(저장 시 지움)을, 로그인 방법은 아래 기억(저장 시 지움·1시간 안전망)을 쓴다
 *   (2026-12-05 재감사 — 예전 60초 바깥 기억은 안쪽 공유 기억을 건너뛰게 해 60초마다 DB 를 읽었다).
 * - 항목마다 실패하면 null(모름) — 한 항목 실패가 묶음 전체를 막지 않는다. 실패는 캐시하지 않는다(unstable_cache 는 throw 를 저장하지 않음).
 */

/**
 * 2026-12-05 재감사 D4·D8: 바깥 60초 기억이 안쪽 공유 기억(동네 소식 설정 1시간)을 감싸면 Next 가 안쪽을 건너뛰어
 * 60초마다 DB 를 다시 읽었다(로컬 재현 12:21·12:22 UTC · unstable-cache.js 「nested … bypass cache」).
 * → 이미 공유 기억이 있는 항목은 감싸지 않고 바로 부른다. 로그인 방법만 여기서 기억한다(저장 시 지움 + 1시간 안전망).
 */
export const HUB_LOGIN_METHODS_TAG = "hub-login-methods";
const LOGIN_METHODS_REVALIDATE_S = 3600;

const loadLoginMethodsCached = unstable_cache(
  async (): Promise<{ providers: string[]; passwordEnabled: boolean }> => {
    const sb = tryCreateSupabaseServiceClient();
    if (!sb) throw new Error("service_unavailable");
    const [rows, settings] = await Promise.all([loadAuthProviderRows(sb), loadAuthLoginSettings()]);
    const providers = sortAuthProviders(rows.filter((row) => row.enabled && hasRequiredOAuthKeys(row))).map((r) => r.provider);
    const password = settings.find((s) => s.provider === "password");
    return { providers, passwordEnabled: password ? password.enabled === true : true };
  },
  ["hub-public-config:login-methods:v2"],
  { revalidate: LOGIN_METHODS_REVALIDATE_S, tags: [HUB_LOGIN_METHODS_TAG] }
);

/** 로그인 방법 저장(관리자 소셜 로그인·로그인 설정) 성공 뒤 호출 */
export function invalidateHubLoginMethodsCache(): void {
  try {
    revalidateTag(HUB_LOGIN_METHODS_TAG, { expire: 0 });
  } catch {
    /* 요청 밖 — 자연 만료 */
  }
}

async function loadEventHeroPresence(): Promise<{ COMMUNITY_HOME: boolean; TRADE_HOME: boolean }> {
  const all = await loadActiveEventHeroBannersShared();
  return {
    COMMUNITY_HOME: all.byPlacement.COMMUNITY_HOME.some((x) => Boolean(x.imageUrl)),
    TRADE_HOME: all.byPlacement.TRADE_HOME.some((x) => Boolean(x.imageUrl)),
  };
}

async function settle<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

export async function loadHubPublicConfig(): Promise<HubPublicConfig> {
  const [home, launch, eventHero, login, strip] = await Promise.all([
    settle(loadHomeLayoutServerCachedStrict()),
    settle(loadDeliveryLaunchSettingsCached()),
    settle(loadEventHeroPresence()),
    settle(loadLoginMethodsCached()),
    settle(getPhilifeShowNeighborOnlyFilterServer()),
  ]);
  return {
    at: Date.now(),
    home: home ? { source: home.source, revision: home.revision, config: home.config } : null,
    deliveryLaunchMode: launch ? toDeliveryLaunchPublicState(launch).mode : null,
    eventHero,
    login,
    philifeNeighborStrip: strip,
  };
}
