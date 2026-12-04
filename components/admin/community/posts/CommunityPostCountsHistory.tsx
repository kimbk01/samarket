"use client";

/**
 * 글 상세 — 조회·공감 「실제 + 더함」과 더한 기록 (docs/audit/info-share-read-audit-2026-12-05.md §8 · Owner 2026-12-05).
 * `조회 91 = 실제 38 + 더함 53` · 더한 기록(시각 PHT · 관리자 · ±N · 사유).
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { communityJsonFetch } from "@/components/admin/community/posts/community-post-admin-shared";

type HistoryItem = {
  id: string;
  actor_name?: string | null;
  view_delta: number;
  like_delta: number;
  reason?: string | null;
  created_at: string;
};

function signed(n: number): string {
  return n > 0 ? `+${formatAdminNumber(n)}` : n < 0 ? `−${formatAdminNumber(-n)}` : "0";
}

export function CommunityPostCountsBreakdown({
  viewActual,
  viewAdded,
  likeActual,
  likeAdded,
}: {
  viewActual: number;
  viewAdded: number;
  likeActual: number;
  likeAdded: number;
}) {
  const { t } = useI18n();
  if (viewAdded <= 0 && likeAdded <= 0) return null;
  return (
    <span className="block text-[12px] text-sam-muted" data-community-postd-counts-breakdown="1">
      {t("admin_community_post_detail_views_n", {
        n: t("admin_info_share_counts_breakdown", {
          total: formatAdminNumber(viewActual + viewAdded),
          actual: formatAdminNumber(viewActual),
          added: formatAdminNumber(viewAdded),
        }),
      })}
      {" · "}
      {t("admin_community_post_detail_likes_n", {
        n: t("admin_info_share_counts_breakdown", {
          total: formatAdminNumber(likeActual + likeAdded),
          actual: formatAdminNumber(likeActual),
          added: formatAdminNumber(likeAdded),
        }),
      })}
    </span>
  );
}

export function CommunityPostCountsHistory({ postId, reloadKey = 0 }: { postId: string; reloadKey?: number }) {
  const { t } = useI18n();
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const r = await communityJsonFetch<{ items?: HistoryItem[] }>(
        `/api/admin/community/engine/posts/counts?postId=${encodeURIComponent(postId)}`
      );
      if (cancel) return;
      if (!r.ok) {
        setFailed(true);
        setItems([]);
        return;
      }
      setFailed(false);
      setItems(r.json.items ?? []);
    })();
    return () => {
      cancel = true;
    };
  }, [postId, reloadKey]);

  if (items === null) return null;
  return (
    <div className="mt-1 text-[12px] text-sam-muted" data-community-postd-counts-history="1">
      <span className="font-medium text-sam-fg">{t("admin_info_share_counts_history_title")}</span>
      {failed ? (
        <span className="block">{t("admin_info_share_counts_history_load_failed")}</span>
      ) : items.length === 0 ? (
        <span className="block">{t("admin_info_share_counts_history_empty")}</span>
      ) : (
        <ul className="mt-0.5 space-y-0.5">
          {items.slice(0, 10).map((it) => (
            <li key={it.id}>
              {t("admin_info_share_counts_history_row", {
                at: formatAdminManilaDateTime(it.created_at),
                actor: it.actor_name || t("admin_community_dash_admin_fallback"),
                view: signed(it.view_delta),
                like: signed(it.like_delta),
                reason: it.reason ?? "",
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
