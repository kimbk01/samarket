"use client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { communityAuthorNameText } from "@/lib/community/community-display-fallbacks";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { normalizeFeedListBodyPreview } from "@/lib/community/community-feed-card-model";
import { useEffect, useState } from "react";
import type { ActiveAdFeedItem as AdFeedPost } from "@/lib/ads/types";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { philifeAppPaths } from "@domain/philife/paths";
import { CM_FEED_CARD_CLASS } from "@/lib/community/community-ui-classes";
import { runSingleFlight } from "@/lib/http/run-single-flight";

const INLINE_AD_CACHE_TTL_MS = 60_000;

let inlineAdListCache: { ads: AdFeedPost[]; expiresAt: number } | null = null;

/**
 * 광고 중(유료 상위노출) 목록 — 현재 보고 있는 글은 제외하고 첫 건 (CM-P2-17).
 * 광고 ② PV-4·PB-21 (2026-11-04): 응답은 글 id + 위쪽 카드 값(`feedPost`)만 — 카드 값이 있는 글만 고른다.
 */
async function loadCommunityInlineAd(currentPostId: string | null): Promise<AdFeedPost | null> {
  const pick = (ads: AdFeedPost[]) =>
    ads.find((a) => a.feedPost != null && (!currentPostId || a.postId !== currentPostId)) ?? null;
  const now = Date.now();
  if (inlineAdListCache && inlineAdListCache.expiresAt > now) {
    return pick(inlineAdListCache.ads);
  }
  return runSingleFlight("community-inline-ad-card:active-plife", async () => {
    const againNow = Date.now();
    if (inlineAdListCache && inlineAdListCache.expiresAt > againNow) {
      return inlineAdListCache.ads;
    }
    try {
      const r = await fetch("/api/ads/active?boardKey=plife", { credentials: "include" });
      const j = (await r.json()) as { ok?: boolean; ads?: AdFeedPost[] };
      const ads = Array.isArray(j.ads) ? j.ads : [];
      inlineAdListCache = { ads, expiresAt: Date.now() + INLINE_AD_CACHE_TTL_MS };
      return ads;
    } catch {
      inlineAdListCache = { ads: [], expiresAt: Date.now() + 10_000 };
      return [];
    }
  }).then(pick);
}

export function CommunityInlineAdCard({ currentPostId = null }: { currentPostId?: string | null }) {
  const { safeT, t } = useI18n();
  const router = useRouter();
  const [ad, setAd] = useState<AdFeedPost | null>(null);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      try {
        const first = await loadCommunityInlineAd(currentPostId);
        if (cancel) return;
        setAd((prev) => (prev?.adId === first?.adId ? prev : first));
      } catch {
        if (!cancel) setAd((prev) => (prev == null ? prev : null));
      }
    })();
    return () => {
      cancel = true;
    };
  }, [currentPostId]);

  /** 광고가 확정되기 전에는 자리를 잡지 않는다 — 없으면 높이 0, 스켈레톤 후 축소(CLS) 없음 (CM-P2-17) */
  if (!ad?.feedPost) return null;

  const post = ad.feedPost;
  const href = ad.postId ? philifeAppPaths.post(ad.postId) : "#";
  const thumb = (Array.isArray(post.images) ? post.images.find((u) => (u ?? "").trim()) : null) ?? null;
  const title = post.title?.trim() || safeT("community_no_title");
  /** 목록 카드와 같은 정리 — 본문 첫머리 사진(`![](…)`)·태그가 요약·첫 화면에 그대로 나오지 않게 */
  const summary = normalizeFeedListBodyPreview((post.summary ?? "").trim() || String(post.content ?? "")).slice(0, 180);

  return (
    <section className="mt-4">
      <div className={CM_FEED_CARD_CLASS}>
        <Link
          href={href}
          className="block active:bg-[var(--cm-primary-soft)]/50"
          onClick={(e) => {
            if (href === "#") {
              e.preventDefault();
              return;
            }
            /** 글 열기 단일 함수 — ‹ 가 지금 글로(N10)·누른 프레임에 첫 화면 (라운지 목록 카드 SSOT §6 12번) */
            openCommunityPost({
              href,
              router,
              event: e,
              /** 작성자는 원래 값만(비면 자리만) — 「익명」 대체 글자는 실제 읽기 화면 표기와 다를 수 있다 */
              seed: { title, authorName: (post.author_name ?? "").trim() || undefined, isAd: true },
            });
          }}
        >
          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <p className="m-0 line-clamp-2 text-[15px] font-semibold leading-[1.4] text-[var(--cm-text)]">{title}</p>
              <p className="mt-1 text-[12px] font-normal leading-[1.4] text-[var(--cm-text-muted)]">
                <span className="text-[var(--cm-text)]">{communityAuthorNameText(post.author_name, t)}</span>
                <span className="mx-1">·</span>
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                  {safeT("community_top_fix_badge")}
                </span>
              </p>
              {summary ? (
                <p className="mt-2 line-clamp-2 rounded-2xl bg-[var(--cm-page-bg)] px-2.5 py-2 text-[13px] font-normal leading-[1.45] text-[var(--cm-text-muted)]">
                  {summary}
                </p>
              ) : null}
            </div>
            {thumb ? (
              <SamarketThumbnail
                src={thumb}
                size={80}
                roundedClassName="rounded-2xl"
                className="ring-1 ring-[var(--cm-border)]"
              />
            ) : null}
          </div>
        </Link>
      </div>
    </section>
  );
}
