/**
 * 광고 감사 2026-12-01 §2 (인트로) — 콘솔 「노출 중」이 소재 언어를 보지 않던 결함.
 * 앱은 기기 언어와 맞는 소재만 받는다(`launchIntroPoolForDevice`: 'all' + 현재 언어). 그래서 한국어 소재는 영어 사용자에게 나오지 않는데
 * 콘솔은 그냥 「노출 중」이었다(운영 12-02: 진행 중 인트로 1개 = ko). 인트로 행에 소재 언어를 붙여 「한국어 사용자만」을 보인다.
 * 쿼리 = 이 쪽 인트로 행이 있을 때만 1번.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";
import { normalizeLaunchIntroPoolLocale } from "@/lib/launch-intro/pool";

export async function attachAdsConsoleIntroLocales<T extends AdsConsoleRow>(
  sb: SupabaseClient,
  rows: readonly T[]
): Promise<T[]> {
  const ids = rows.filter((r) => r.kind === "intro").map((r) => r.id);
  if (!ids.length) return [...rows];
  const { data, error } = await sb.from("launch_intro_creatives").select("id, locale").in("id", ids);
  // 읽기 실패 = 언어 표시 없음(화면은 예전과 같음) — 상태·조치에는 영향 없음
  if (error) {
    console.error("[ads-console] intro locale read", error.message);
    return [...rows];
  }
  const byId = new Map<string, "ko" | "en" | null>();
  for (const r of (data ?? []) as { id?: string; locale?: unknown }[]) {
    const loc = normalizeLaunchIntroPoolLocale(r.locale);
    if (r.id) byId.set(String(r.id), loc === "all" ? null : loc);
  }
  return rows.map((r) => (r.kind === "intro" ? { ...r, introLocale: byId.get(r.id) ?? null } : r));
}
