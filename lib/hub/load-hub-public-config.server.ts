import "server-only";
import { unstable_cache } from "next/cache";
import { hasRequiredOAuthKeys, sortAuthProviders } from "@/lib/auth/auth-providers";
import { loadAuthProviderRows } from "@/lib/auth/auth-provider-store";
import { loadAuthLoginSettings } from "@/lib/auth/login-settings";
import { getPhilifeShowNeighborOnlyFilterServer } from "@/lib/community-feed/philife-neighborhood-section";
import { loadDeliveryLaunchSettingsCached } from "@/lib/delivery/launch/delivery-launch-settings.server";
import { toDeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import { loadHomeLayoutServerCachedStrict } from "@/lib/home/load-home-layout-server";
import type { HubPublicConfig } from "@/lib/hub/hub-public-config-contract";
import { loadActiveEventHeroBanners } from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

/**
 * 허브 첫 화면 자리용 공개 설정 묶음 (남은 위험 설계 판 2 §7-1-2).
 *
 * - 홈 구성·배달 오픈 상태는 이미 있는 서버 캐시(어드민 저장 시 태그 만료)를 그대로 쓴다.
 * - 이벤트 배너·로그인 방법·관심이웃 띠는 서버 캐시가 없어 여기서 60초 공유 캐시를 둔다 — 이 묶음(첫 화면 자리 전용)에만 쓰고,
 *   실제 화면은 지금처럼 각자의 API 로 새 값을 받는다. 어드민 변경 뒤 최대 60초는 자리가 옛 값일 수 있다(설계 §7-4 남는 경우 1).
 * - 항목마다 실패하면 null(모름) — 한 항목 실패가 묶음 전체를 막지 않는다. 실패는 캐시하지 않는다(unstable_cache 는 throw 를 저장하지 않음).
 */

const SHARED_TTL_S = 60;

const loadEventHeroPresenceCached = unstable_cache(
  async (): Promise<{ COMMUNITY_HOME: boolean; TRADE_HOME: boolean }> => {
    const sb = tryCreateSupabaseServiceClient();
    if (!sb) throw new Error("service_unavailable");
    const [community, trade] = await Promise.all([
      loadActiveEventHeroBanners(sb, { placement: "COMMUNITY_HOME" }),
      loadActiveEventHeroBanners(sb, { placement: "TRADE_HOME" }),
    ]);
    return {
      COMMUNITY_HOME: community.some((x) => Boolean(x.imageUrl)),
      TRADE_HOME: trade.some((x) => Boolean(x.imageUrl)),
    };
  },
  ["hub-public-config:event-hero:v1"],
  { revalidate: SHARED_TTL_S }
);

const loadLoginMethodsCached = unstable_cache(
  async (): Promise<{ providers: string[]; passwordEnabled: boolean }> => {
    const sb = tryCreateSupabaseServiceClient();
    if (!sb) throw new Error("service_unavailable");
    const [rows, settings] = await Promise.all([loadAuthProviderRows(sb), loadAuthLoginSettings()]);
    const providers = sortAuthProviders(rows.filter((row) => row.enabled && hasRequiredOAuthKeys(row))).map((r) => r.provider);
    const password = settings.find((s) => s.provider === "password");
    return { providers, passwordEnabled: password ? password.enabled === true : true };
  },
  ["hub-public-config:login-methods:v1"],
  { revalidate: SHARED_TTL_S }
);

const loadPhilifeNeighborStripCached = unstable_cache(
  async (): Promise<boolean> => getPhilifeShowNeighborOnlyFilterServer(),
  ["hub-public-config:philife-neighbor-strip:v1"],
  { revalidate: SHARED_TTL_S }
);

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
    settle(loadEventHeroPresenceCached()),
    settle(loadLoginMethodsCached()),
    settle(loadPhilifeNeighborStripCached()),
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
