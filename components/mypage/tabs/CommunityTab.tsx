"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { NeighborFollowScreen } from "@/components/mypage/community/NeighborFollowScreen";
import { MyPageQuickActions } from "@/components/mypage/MyPageQuickActions";
import { MyPageSectionHeader } from "@/components/mypage/MyPageSectionHeader";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAppDate } from "@/lib/i18n/locale-for-app-language";
import { resolveCommunityTopicUILabel } from "@/lib/i18n/community-topic-label-i18n";
import { resolveApiErrorText } from "@/lib/i18n/api-error-text";
import { communityRegionLabelText } from "@/lib/community/community-display-fallbacks";
import { philifePostLikeUrl } from "@/lib/philife/api";

type CommunityPostPreview = {
  id: string;
  title: string;
  topic_name?: string | null;
  topic_name_en?: string | null;
  topic_slug?: string | null;
  region_label?: string | null;
  created_at?: string | null;
  comment_count?: number;
};

type CommunityCommentItem = {
  id: string;
  postId: string;
  postTitle: string;
  regionLabel?: string | null;
  content: string;
  createdAt: string;
};

type CommunityFavoriteItem = {
  id: string;
  postId: string;
  title: string;
  regionLabel?: string | null;
  createdAt: string;
};

type CommunityReportItem = {
  id: string;
  channel: "community" | "messenger";
  targetType: string;
  targetId: string;
  title: string;
  reasonType: string;
  status: string;
  createdAt: string;
};

export function CommunityTab({ section }: { section: string }) {
  const { t, safeT } = useI18n();
  if (section === "posts") {
    return <MyCommunityPostsPanel />;
  }

  if (section === "comments") {
    return (
      <MyCommunityActivityPanel
        title={safeT("mypage_comp_nav_sec_community_comments_label")}
        description={t("mypage_comp_nav_sec_community_comments_desc")}
        mode="comments"
      />
    );
  }

  if (section === "favorites") {
    return (
      <MyCommunityActivityPanel
        title={safeT("mypage_comp_nav_sec_community_favorites_label")}
        description={t("mypage_comp_nav_sec_community_favorites_desc")}
        mode="favorites"
      />
    );
  }

  if (section === "liked") {
    return (
      <MyCommunityActivityPanel
        title={safeT("mypage_comp_nav_sec_community_liked_label")}
        description={t("mypage_comp_nav_sec_community_liked_desc")}
        mode="liked"
      />
    );
  }

  if (section === "users") {
    /** 관심이웃 — 내정보 › 라운지 › 관심이웃 과 같은 화면 (관심이웃 설계 B · 이중 테두리 제거 E7) */
    return <NeighborFollowScreen mode="view" />;
  }

  if (section === "reports") {
    return (
      <MyCommunityActivityPanel
        title={safeT("mypage_comp_nav_sec_community_reports_label")}
        description={t("mypage_comp_nav_sec_community_reports_desc")}
        mode="reports"
      />
    );
  }

  return <MyCommunityPostsPanel />;
}

function MyCommunityPostsPanel() {
  const { t, language } = useI18n();
  const router = useRouter();
  const [items, setItems] = useState<CommunityPostPreview[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        // 본문은 비행 안에서 1회만 파싱 — 합류한 호출이 같은 Response 본문을 두 번 읽지 않게 한다.
        const posts = await runSingleFlight("me:community-posts:limit=6", async () => {
          const res = await fetch("/api/me/community-posts?limit=6", {
            credentials: "include",
            cache: "no-store",
          });
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            posts?: CommunityPostPreview[];
          };
          return res.ok && json.ok && Array.isArray(json.posts) ? json.posts : [];
        });
        if (!cancelled) {
          setItems(posts);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-4">
      <MyPageSectionHeader description={t("mypage_comp_nav_sec_community_posts_desc")} />
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface">
        {loading ? (
          <div className="px-4 py-8 text-center sam-text-helper text-sam-muted">{t("mypage_comp_community_loading")}</div>
        ) : items.length === 0 ? (
          <div className="px-4 py-8 text-center sam-text-helper text-sam-muted">
            {t("mypage_comp_community_posts_empty")}
          </div>
        ) : (
          <div className="divide-y divide-sam-border">
            {items.map((item) => (
              <Link
                key={item.id}
                href={`/philife/${encodeURIComponent(item.id)}`}
                /** 글 열기 단일 함수 — ‹ 가 이 화면으로 (라운지 목록 카드 SSOT §6 8번) */
                onClick={(e) => openCommunityPost({ postId: item.id, router, event: e, seed: { title: item.title ?? "" } })}
                className="block px-4 py-3 hover:bg-sam-app"
              >
                <p className="sam-text-body font-semibold text-sam-fg">{item.title}</p>
                <p className="mt-1 sam-text-helper text-sam-muted">
                  {resolveCommunityTopicUILabel(
                    language,
                    item.topic_name ?? "",
                    item.topic_name_en,
                    item.topic_slug ?? undefined
                  ) || t("mypage_comp_community_topic_fallback")}{" "}
                  · {communityRegionLabelText(item.region_label, t) || t("mypage_comp_community_region_none")} ·{" "}
                  {t("mypage_comp_community_comments_count", { count: item.comment_count ?? 0 })}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
      <MyPageQuickActions
        items={[{ label: t("mypage_comp_community_view_all"), href: "/mypage/community-posts", caption: t("mypage_comp_community_view_all_caption") }]}
      />
    </div>
  );
}

function SectionShell({
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <MyPageSectionHeader description={description} />
      {children}
    </div>
  );
}

function MyCommunityActivityPanel({
  title,
  description,
  mode,
}: {
  title: string;
  description: string;
  mode: "comments" | "favorites" | "liked" | "reports";
}) {
  const { t, language } = useI18n();
  /**
   * 활동 목록은 첫 화면 값 없이 이동만 — 서버가 지운·숨긴 글 제목을 「삭제된 글」·빈 글자로 바꿔 보내므로
   * 그 값을 읽기 첫 화면에 그리면 실제 화면과 다르다. 들어온 주소 기록(‹)은 같은 함수가 한다.
   */
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [comments, setComments] = useState<CommunityCommentItem[]>([]);
  const [likedPosts, setLikedPosts] = useState<CommunityFavoriteItem[]>([]);
  const [savedPosts, setSavedPosts] = useState<CommunityFavoriteItem[]>([]);
  const [reports, setReports] = useState<CommunityReportItem[]>([]);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await runSingleFlight("me:community-activity:get", () =>
          fetch("/api/me/community-activity", {
            credentials: "include",
            cache: "no-store",
          })
        );
        // Clone: single-flight may share one Response across remounts (i18n `t` churn).
        const json = (await res.clone().json().catch(() => ({}))) as {
          ok?: boolean;
          comments?: CommunityCommentItem[];
          likedPosts?: CommunityFavoriteItem[];
          savedPosts?: CommunityFavoriteItem[];
          favoritePosts?: CommunityFavoriteItem[];
          reports?: CommunityReportItem[];
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.ok) {
          /** 서버 코드·DB 원문은 화면에 내보내지 않는다 (재감사 2026-11-27) */
          setError(
            resolveApiErrorText({ json, status: res.status, fallbackKey: "mypage_comp_community_activity_load_failed", t })
          );
          return;
        }
        setError(null);
        setComments(Array.isArray(json.comments) ? json.comments : []);
        setLikedPosts(Array.isArray(json.likedPosts) ? json.likedPosts : []);
        const saves = Array.isArray(json.savedPosts)
          ? json.savedPosts
          : Array.isArray(json.favoritePosts)
            ? json.favoritePosts
            : [];
        setSavedPosts(saves);
        setReports(Array.isArray(json.reports) ? json.reports : []);
      } catch {
        if (!cancelled) setError(t("mypage_comp_community_activity_load_failed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t]);

  const unsavePost = async (postId: string) => {
    setBusyPostId(postId);
    setError(null);
    try {
      const res = await fetch(`/api/community/posts/${encodeURIComponent(postId)}/save`, {
        method: "POST",
        credentials: "include",
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; saved?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setError(resolveApiErrorText({ json, status: res.status, fallbackKey: "mypage_comp_community_unsave_failed", t }));
        return;
      }
      if (json.saved === true) {
        // Toggle flipped to saved — re-toggle to force unsave (should be rare)
        const res2 = await fetch(`/api/community/posts/${encodeURIComponent(postId)}/save`, {
          method: "POST",
          credentials: "include",
        });
        const json2 = (await res2.json().catch(() => ({}))) as { ok?: boolean; saved?: boolean };
        if (!res2.ok || !json2.ok || json2.saved === true) {
          setError(t("mypage_comp_community_unsave_failed"));
          return;
        }
      }
      setSavedPosts((prev) => prev.filter((row) => row.postId !== postId));
    } catch {
      setError(t("mypage_comp_community_unsave_failed"));
    } finally {
      setBusyPostId(null);
    }
  };

  const unlikePost = async (postId: string) => {
    setBusyPostId(postId);
    setError(null);
    try {
      /** 원하는 상태(공감 해제)를 명시 — 토글 2회 우회 불필요 (CM-R-08) */
      const res = await fetch(philifePostLikeUrl(postId), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ liked: false }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; liked?: boolean; error?: string };
      if (!res.ok || !json.ok || json.liked === true) {
        setError(resolveApiErrorText({ json, status: res.status, fallbackKey: "mypage_comp_community_unlike_failed", t }));
        return;
      }
      setLikedPosts((prev) => prev.filter((row) => row.postId !== postId));
    } catch {
      setError(t("mypage_comp_community_unlike_failed"));
    } finally {
      setBusyPostId(null);
    }
  };

  const content =
    mode === "comments" ? (
      <ActivityList
        loading={loading}
        error={error}
        emptyMessage={t("mypage_comp_community_comments_empty")}
        items={comments.map((item) => (
          <Link
            key={item.id}
            href={`/philife/${encodeURIComponent(item.postId)}`}
            onClick={(e) => openCommunityPost({ postId: item.postId, router, event: e })}
            className="block px-4 py-3 hover:bg-sam-app"
          >
            <p className="sam-text-body font-medium text-sam-fg">{item.postTitle}</p>
            <p className="mt-1 line-clamp-2 sam-text-body-secondary text-sam-muted">{item.content}</p>
            <p className="mt-1 sam-text-helper text-sam-meta">
              {[communityRegionLabelText(item.regionLabel, t), formatAppDate(item.createdAt, language)].filter(Boolean).join(" · ")}
            </p>
          </Link>
        ))}
      />
    ) : mode === "liked" ? (
      <ActivityList
        loading={loading}
        error={error}
        emptyMessage={t("mypage_comp_community_liked_empty")}
        items={likedPosts.map((item) => (
          <div key={item.id} className="flex items-center gap-2 px-4 py-3">
            <Link
              href={`/philife/${encodeURIComponent(item.postId)}`}
              onClick={(e) => openCommunityPost({ postId: item.postId, router, event: e })}
              className="min-w-0 flex-1 hover:opacity-80"
            >
              <p className="sam-text-body font-medium text-sam-fg">{item.title}</p>
              <p className="mt-1 sam-text-helper text-sam-meta">
                {[communityRegionLabelText(item.regionLabel, t), formatAppDate(item.createdAt, language)].filter(Boolean).join(" · ")}
              </p>
            </Link>
            <button
              type="button"
              disabled={busyPostId === item.postId}
              className="shrink-0 sam-text-body-secondary text-red-600 disabled:opacity-50"
              onClick={() => void unlikePost(item.postId)}
            >
              {busyPostId === item.postId ? t("mypage_comp_community_unliking") : t("mypage_comp_community_unlike")}
            </button>
          </div>
        ))}
      />
    ) : mode === "favorites" ? (
      <ActivityList
        loading={loading}
        error={error}
        emptyMessage={t("mypage_comp_community_favorites_empty")}
        items={savedPosts.map((item) => (
          <div key={item.id} className="flex items-center gap-2 px-4 py-3">
            <Link
              href={`/philife/${encodeURIComponent(item.postId)}`}
              onClick={(e) => openCommunityPost({ postId: item.postId, router, event: e })}
              className="min-w-0 flex-1 hover:opacity-80"
            >
              <p className="sam-text-body font-medium text-sam-fg">{item.title}</p>
              <p className="mt-1 sam-text-helper text-sam-meta">
                {[communityRegionLabelText(item.regionLabel, t), formatAppDate(item.createdAt, language)].filter(Boolean).join(" · ")}
              </p>
            </Link>
            <button
              type="button"
              disabled={busyPostId === item.postId}
              className="shrink-0 sam-text-body-secondary text-red-600 disabled:opacity-50"
              onClick={() => void unsavePost(item.postId)}
            >
              {busyPostId === item.postId ? t("mypage_comp_community_unsaving") : t("mypage_comp_community_unsave")}
            </button>
          </div>
        ))}
      />
    ) : (
      <ActivityList
        loading={loading}
        error={error}
        emptyMessage={t("mypage_comp_community_reports_empty")}
        items={reports.map((item) => {
          const href =
            item.channel === "community" && item.targetType === "post" && item.targetId
              ? `/philife/${encodeURIComponent(item.targetId)}`
              : null;
          const body = (
            <>
              <p className="sam-text-body font-medium text-sam-fg">{item.title}</p>
              <p className="mt-1 sam-text-helper text-sam-muted">
                {[
                  item.channel === "community" ? t("mypage_comp_community_channel_community") : t("mypage_comp_community_channel_messenger"),
                  item.reasonType,
                  item.status,
                  formatAppDate(item.createdAt, language),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </>
          );
          return href ? (
            <Link
              key={item.id}
              href={href}
              /** 신고 제목은 글 제목이 아니라 첫 화면 값 없이 이동만(기록·‹ 는 같은 규칙) */
              onClick={(e) => openCommunityPost({ href, router, event: e })}
              className="block px-4 py-3 hover:bg-sam-app"
            >
              {body}
            </Link>
          ) : (
            <div key={item.id} className="px-4 py-3">
              {body}
            </div>
          );
        })}
      />
    );

  return (
    <SectionShell title={title} description={description}>
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface">{content}</div>
    </SectionShell>
  );
}

function ActivityList({
  loading,
  error,
  emptyMessage,
  items,
}: {
  loading: boolean;
  error: string | null;
  emptyMessage: string;
  items: ReactNode[];
}) {
  const { t } = useI18n();
  if (loading) {
    return <div className="px-4 py-8 text-center sam-text-helper text-sam-muted">{t("mypage_comp_community_loading")}</div>;
  }
  if (error) {
    return <div className="px-4 py-8 text-center sam-text-helper text-red-600">{error}</div>;
  }
  if (items.length === 0) {
    return <div className="px-4 py-8 text-center sam-text-helper text-sam-muted">{emptyMessage}</div>;
  }
  return <div className="divide-y divide-sam-border">{items}</div>;
}
