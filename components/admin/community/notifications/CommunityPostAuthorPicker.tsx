"use client";

/**
 * 정보 공유 알림 「이 글 작성자」 글 고르기 (설계 §5-3 S12 · 시안 §4-9).
 * 알림 화면과 같은 가드의 전용 조회 — 검색 `GET /api/admin/notification-campaigns/author-posts?q=` ·
 * 한 글 `?postId=` (D7 정리: 게시글 운영 API 는 정보 공유 content 키라 알림 화면 권한과 달랐다).
 * 받는 사람은 보낼 때 서버가 글에서 다시 정한다.
 */
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";

export type CommunityAuthorPost = {
  postId: string;
  title: string;
  userId: string;
  authorLabel: string | null;
};

type PostRow = { id?: string; title?: string | null; user_id?: string | null; origin_kind?: string | null; author_label?: string | null };

export function toCommunityAuthorPost(row: PostRow | null | undefined): CommunityAuthorPost | null {
  const postId = typeof row?.id === "string" ? row.id : "";
  const userId = typeof row?.user_id === "string" ? row.user_id : "";
  if (!postId || !userId || (row?.origin_kind ?? "member") !== "member") return null;
  return { postId, title: String(row?.title ?? ""), userId, authorLabel: row?.author_label ?? null };
}

/** `?postId=` 로 열 때 — 그 글과 작성자를 읽는다 (회원 글이 아니면 null) */
export async function loadCommunityAuthorPost(postId: string): Promise<CommunityAuthorPost | null> {
  const res = await fetch(`/api/admin/notification-campaigns/author-posts?postId=${encodeURIComponent(postId)}`, {
    credentials: "include",
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; post?: PostRow };
  return res.ok && j.ok ? toCommunityAuthorPost(j.post) : null;
}

export function CommunityPostAuthorPicker({
  value,
  onChange,
  fieldClass,
}: {
  value: CommunityAuthorPost | null;
  onChange: (next: CommunityAuthorPost | null) => void;
  fieldClass: string;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<CommunityAuthorPost[] | null>(null);
  const [failed, setFailed] = useState(false);

  const search = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const sp = new URLSearchParams({ limit: "10" });
      if (q.trim()) sp.set("q", q.trim());
      const res = await fetch(`/api/admin/notification-campaigns/author-posts?${sp.toString()}`, { credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; posts?: PostRow[] };
      if (!res.ok || !j.ok) {
        setFailed(true);
        setResults(null);
        return;
      }
      setResults((j.posts ?? []).map(toCommunityAuthorPost).filter((p): p is CommunityAuthorPost => p !== null));
    } catch {
      setFailed(true);
      setResults(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-sm" data-community-post-author-picker="1">
      {value ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-medium text-sam-fg" data-community-post-author-title="1">
              {value.title || "—"}
            </span>
            <span className="block text-xs text-sam-muted">
              {t("admin_info_share_scope_n_author_label", { name: value.authorLabel || value.userId })}
            </span>
          </span>
          <AdminActionButton variant="secondary" size="sm" onClick={() => onChange(null)}>
            {t("admin_info_share_scope_n_author_change")}
          </AdminActionButton>
        </div>
      ) : (
        <>
          <span className="text-sam-muted">{t("admin_info_share_scope_n_author_pick")}</span>
          <div className="flex gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void search();
                }
              }}
              placeholder={t("admin_info_share_scope_n_author_search_placeholder")}
              className={fieldClass}
            />
            <AdminActionButton variant="secondary" disabled={busy} onClick={() => void search()}>
              {t("admin_info_share_scope_n_author_search")}
            </AdminActionButton>
          </div>
          {failed ? <p className="text-xs text-sam-danger">{t("admin_info_share_scope_n_author_search_failed")}</p> : null}
          {results && results.length === 0 ? (
            <p className="text-xs text-sam-muted">{t("admin_info_share_scope_n_author_search_empty")}</p>
          ) : null}
          {results && results.length > 0 ? (
            <ul className="divide-y divide-sam-border rounded-ui-rect border border-sam-border">
              {results.map((p) => (
                <li key={p.postId}>
                  <AdminListItemButton onClick={() => onChange(p)} className="px-3">
                    <span className="block font-medium text-sam-fg [overflow-wrap:anywhere]">{p.title || "—"}</span>
                    <span className="block text-xs text-sam-muted">{p.authorLabel || p.userId}</span>
                  </AdminListItemButton>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
