/**
 * 전체 광고 목록 그림 칸 (설계 v4 §6-2) — 원장 행에 그림이 없는 종류만 한 쪽 행에 대해 채운다.
 * - 피드 배너(feed_member·feed_admin·feed_event): 캠페인의 켜진 첫 소재 `feed_ad_creatives.image_url` (상세 화면과 같은 규칙)
 * - 인트로 소재: `launch_intro_creatives.image_path` → 공개 주소
 * 읽기 실패는 그림 없이 둔다(목록은 그대로).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";
import { LAUNCH_INTRO_PUBLIC_BUCKET } from "@/lib/launch-intro/document";

const FEED_KINDS = new Set(["feed_member", "feed_admin", "feed_event"]);

/** 피드 배너 행 → 소재를 찾을 캠페인 id (회원 신청 행은 연결 캠페인) */
export function adsConsoleFeedCampaignIdOf(row: Pick<AdsConsoleRow, "kind" | "id" | "linkedCampaignId">): string | null {
  if (!FEED_KINDS.has(row.kind)) return null;
  if (row.kind === "feed_member") return row.linkedCampaignId || null;
  return row.linkedCampaignId || row.id;
}

export async function attachAdsConsoleThumbnails<T extends AdsConsoleRow>(sb: SupabaseClient, rows: T[]): Promise<T[]> {
  const feedIds = [...new Set(rows.filter((r) => !r.imageUrl).map(adsConsoleFeedCampaignIdOf).filter((x): x is string => !!x))];
  const introIds = [...new Set(rows.filter((r) => !r.imageUrl && r.kind === "intro").map((r) => r.id))];
  if (!feedIds.length && !introIds.length) return rows;
  const feedImg = new Map<string, string>();
  const introImg = new Map<string, string>();
  /** 광고 감사 2026-12-01: 인트로 소재 언어도 같은 조회에서 (콘솔 「한국어 사용자에게만」 문구 · 조회 1번) */
  const introLocale = new Map<string, "ko" | "en" | null>();
  await Promise.all([
    feedIds.length
      ? sb
          .from("feed_ad_creatives")
          .select("campaign_id, image_url, sort_order")
          .in("campaign_id", feedIds)
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .then(({ data, error }) => {
            if (error) {
              console.error("[ads-console list] feed thumbnails read failed", error.message);
              return;
            }
            for (const c of (data ?? []) as { campaign_id?: string; image_url?: string | null }[]) {
              const url = c.image_url?.trim();
              if (c.campaign_id && url && !feedImg.has(c.campaign_id)) feedImg.set(c.campaign_id, url);
            }
          })
      : Promise.resolve(),
    introIds.length
      ? sb
          .from("launch_intro_creatives")
          .select("id, image_path, locale")
          .in("id", introIds)
          .then(({ data, error }) => {
            if (error) {
              console.error("[ads-console list] intro thumbnails read failed", error.message);
              return;
            }
            for (const c of (data ?? []) as { id?: string; image_path?: string | null; locale?: unknown }[]) {
              if (c.id) introLocale.set(c.id, c.locale === "ko" || c.locale === "en" ? c.locale : null);
              if (!c.id || !c.image_path) continue;
              introImg.set(c.id, sb.storage.from(LAUNCH_INTRO_PUBLIC_BUCKET).getPublicUrl(c.image_path).data.publicUrl);
            }
          })
      : Promise.resolve(),
  ]);
  return rows.map((r) => {
    if (r.kind === "intro") {
      const url = r.imageUrl ? null : introImg.get(r.id);
      return { ...r, ...(url ? { imageUrl: url } : {}), introLocale: introLocale.get(r.id) ?? null };
    }
    if (r.imageUrl) return r;
    const fid = adsConsoleFeedCampaignIdOf(r);
    const url = fid ? feedImg.get(fid) : undefined;
    return url ? { ...r, imageUrl: url } : r;
  });
}
