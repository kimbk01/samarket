import { unstable_cache } from "next/cache";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  cloneHomeLayout,
  DEFAULT_HOME_LAYOUT,
  HOME_LAYOUT_SERVER_CACHE_TAG,
  HOME_LAYOUT_SETTINGS_KEY,
  isHomeBannerDeleted,
  normalizeHomeLayout,
  type HomeLayoutConfig,
} from "@/lib/home/home-layout-contract";

export type HomeLayoutServerPayload = {
  source: "db" | "default";
  config: HomeLayoutConfig;
  /** 낙관적 동시성용 판 번호 — `admin_settings.updated_at` (없으면 null) */
  revision: string | null;
};

/** DB 읽기 실패 — 캐시에 기본값이 저장되지 않도록 던진다 (감사 E5·E15 2026-11-09) */
export class HomeLayoutReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HomeLayoutReadError";
  }
}

/**
 * 캐시 없이 읽기 — 어드민 GET·저장 직전 비교용.
 * 읽기 오류면 `HomeLayoutReadError` 를 던진다(기본값으로 바꿔 돌려주지 않음 — 저장값이 없는 것과 구분).
 */
export async function loadHomeLayoutFromStore(): Promise<HomeLayoutServerPayload> {
  const sb = tryGetSupabaseForStores();
  if (!sb) return { source: "default", config: cloneHomeLayout(DEFAULT_HOME_LAYOUT), revision: null };
  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json, updated_at")
    .eq("key", HOME_LAYOUT_SETTINGS_KEY)
    .maybeSingle();
  if (error) throw new HomeLayoutReadError(error.message);
  const valueJson = (data as { value_json?: unknown } | null)?.value_json ?? null;
  const updatedAt = (data as { updated_at?: string | null } | null)?.updated_at ?? null;
  return {
    source: valueJson ? "db" : "default",
    config: normalizeHomeLayout(valueJson),
    revision: valueJson ? updatedAt : null,
  };
}

const loadHomeLayoutCachedInternal = unstable_cache(
  async (): Promise<HomeLayoutServerPayload> => loadHomeLayoutFromStore(),
  ["home-layout:server:v2"],
  /**
   * 어드민 저장은 태그로 즉시 만료 — 자연 만료는 안전망(1시간).
   * 2026-11-27 운영: 5분 자연 만료만으로 16.9시간 183번 읽음(최종 설계 단계 1).
   */
  { revalidate: 3600, tags: [HOME_LAYOUT_SERVER_CACHE_TAG] }
);

/** 고객에게 주는 구성 — 삭제 표시된 홈 배너는 빼고 준다(어드민 「삭제됨」 목록에만 남는다 · 광고 설계 v4 5-1) */
export function customerHomeLayout(config: HomeLayoutConfig): HomeLayoutConfig {
  const c = cloneHomeLayout(config);
  return { ...c, banners: c.banners.filter((b) => !isHomeBannerDeleted(b)) };
}

/**
 * 서버 캐시 읽기 — 읽기 실패는 던진다(기본값으로 바꾸지 않음). 허브 공개 설정 묶음이 쓴다:
 * 실패 = 「모름(null)」 → 앱은 지난 운영 구성을 유지하고, `source:"default"` 는 저장값이 정말 없을 때만 온다(재감사 2회차).
 */
export async function loadHomeLayoutServerCachedStrict(): Promise<HomeLayoutServerPayload> {
  const p = await loadHomeLayoutCachedInternal();
  return { source: p.source, config: customerHomeLayout(p.config), revision: p.revision };
}

/** 앱 홈 — 서버 캐시(어드민 저장 시 태그 즉시 만료). 읽기 실패는 캐시하지 않고 이번 요청만 기본값 */
export async function loadHomeLayoutServerCached(): Promise<HomeLayoutServerPayload> {
  try {
    const p = await loadHomeLayoutCachedInternal();
    return { source: p.source, config: customerHomeLayout(p.config), revision: p.revision };
  } catch (e) {
    console.warn("[home-layout] load fallback (not cached):", e instanceof Error ? e.message : e);
    return { source: "default", config: cloneHomeLayout(DEFAULT_HOME_LAYOUT), revision: null };
  }
}
