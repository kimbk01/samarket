"use client";

/**
 * 게시글 상세 「댓글」 탭 (정보 공유 설계 §5-4 게시글 상세 · 시안 §4-5).
 * 이 글의 댓글 목록만 보여 주고, 각 줄은 댓글 화면 `/admin/community/comments?commentId=<id>` 로 간다 — 댓글 시트(수정·숨기기·삭제)는 그 화면이 연다.
 * 읽기는 댓글 화면과 같은 목록 API(`/api/admin/community/engine/comments?postId=`).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  CommunityStatusBadge,
  CommunityTimeCell,
  communityDetailHref,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { communityJsonFetch } from "@/components/admin/community/posts/community-post-admin-shared";

type CommentRow = {
  id: string;
  parent_id?: string | null;
  content?: string | null;
  status?: string | null;
  author_label?: string | null;
  created_at?: string | null;
};

const PAGE = 50;

export function CommunityPostCommentsTab({
  postId,
  total,
  returnTo,
  reloadKey,
}: {
  postId: string;
  total: number;
  returnTo: string;
  reloadKey: number;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [rows, setRows] = useState<CommentRow[] | null>(null);
  const [err, setErr] = useState<{ code: string; status: number } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancel = false;
    setErr(null);
    void (async () => {
      const r = await communityJsonFetch<{ comments?: CommentRow[] }>(
        `/api/admin/community/engine/comments?postId=${encodeURIComponent(postId)}&limit=${PAGE}`
      );
      if (cancel) return;
      if (r.ok) setRows(Array.isArray(r.json.comments) ? r.json.comments : []);
      else setErr({ code: r.code, status: r.status });
    })();
    return () => {
      cancel = true;
    };
  }, [postId, reloadKey, retry]);

  if (err) return <AdminErrorState ko={ko} code={err.code} httpStatus={err.status} onRetry={() => setRetry((n) => n + 1)} />;
  if (!rows) return <AdminLoadingState ko={ko} />;
  if (rows.length === 0) return <AdminEmptyState ko={ko} message={t("admin_info_share_e_comments_empty")} />;

  return (
    <div className="space-y-2" data-community-post-comments="1">
      <ul className="divide-y divide-sam-border-soft">
        {rows.map((c) => (
          <li key={c.id}>
            <Link
              href={communityDetailHref(`/admin/community/comments?commentId=${encodeURIComponent(c.id)}`, returnTo)}
              className="flex items-start gap-2 px-1 py-2 hover:bg-sam-app"
              data-community-post-comment={c.id}
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[13px] text-sam-fg [overflow-wrap:anywhere]">
                  {c.parent_id ? <span className="mr-1 text-sam-muted">↳ {t("admin_info_share_e_comments_reply")}</span> : null}
                  {String(c.content ?? "").trim() || "—"}
                </span>
                <span className="block text-[12px] text-sam-muted">{c.author_label || "—"}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-0.5">
                <CommunityStatusBadge domain="content_status" value={c.status ?? "active"} ko={ko} />
                <CommunityTimeCell iso={c.created_at} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {total > rows.length ? (
        <Link
          href={communityDetailHref(`/admin/community/comments?postId=${encodeURIComponent(postId)}`, returnTo)}
          className="inline-block text-[13px] text-sam-info hover:underline"
        >
          {t("admin_info_share_e_comments_open_all")}
        </Link>
      ) : null}
    </div>
  );
}
