"use client";

/**
 * 댓글 상세 시트 (정보 공유 어드민 3단계 · 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C4 · §5-4 「댓글」 시트).
 * 내용: 댓글 전문 · 작성자(회원 상세, returnTo) · 원글 링크 · 상태 · 신고 수 · 수정 이력.
 * 하단 고정 줄: 닫기(왼쪽) / 댓글 수정(L2) · 숨기기(경고 L2) · 삭제(위험 L2) · 영구 삭제(위험 L3 · 대상명 = 댓글 앞부분 재입력 · 최고 관리자).
 * 조치 시트를 여는 동안 이 시트는 접고, 조치가 끝나면 최신 내용으로 다시 연다(시트 두 장 겹침 없음).
 * 주소 `?commentId=` 로 들어오면 그 댓글이 목록에 없어도 이 시트가 단건 조회로 연다.
 */
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminFormSheet, AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import {
  CommunityActionSheet,
  CommunityAuthorCell,
  CommunityTimeCell,
  communityDetailHref,
} from "@/components/admin/community/kit/CommunityAdminKit";
import {
  COMMUNITY_POSTS_LIST_PATH,
  communityJsonFetch,
  communityPostErrorText,
  type CommunityBanner,
} from "@/components/admin/community/posts/community-post-admin-shared";
import {
  resolveCommunityCommentModerationKind,
  type CommunityCommentModerationKind,
} from "@/lib/community-feed/comment-display";
import { COMMUNITY_HARD_DELETE_MIN_DAYS } from "@/lib/admin/community-admin/community-admin-reason";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";

export type CommunityCommentRow = {
  id: string;
  post_id?: string | null;
  parent_id?: string | null;
  user_id?: string | null;
  content?: string | null;
  status?: string | null;
  like_count?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  post_title?: string | null;
  topic_slug?: string | null;
  author_label?: string | null;
  author_nickname?: string | null;
  author_username?: string | null;
  kind?: "comment" | "reply" | null;
  parent_content_preview?: string | null;
  report_count?: number | null;
  open_report_count?: number | null;
  reported?: boolean | null;
  moderation_kind?: CommunityCommentModerationKind | null;
  moderator_label?: string | null;
  moderated_at?: string | null;
  moderation_reason?: string | null;
};

type Revision = {
  id: string;
  prev_content: string | null;
  new_content: string | null;
  editor_label: string | null;
  reason: string | null;
  created_at: string | null;
};

/** 상태 배지 4종 (설계 §6.7) — 목록과 같은 표 */
export const COMMENT_MODERATION_BADGE: Record<
  CommunityCommentModerationKind,
  { key: MessageKey; tone: "success" | "neutral" | "danger" | "warning" }
> = {
  active: { key: "admin_community_comments_state_active", tone: "success" },
  deleted_by_author: { key: "admin_community_comments_state_deleted_by_author", tone: "neutral" },
  deleted_by_admin: { key: "admin_community_comments_state_deleted_by_admin", tone: "danger" },
  hidden: { key: "admin_community_comments_state_hidden", tone: "warning" },
};

export function commentModerationKindOf(r: CommunityCommentRow): CommunityCommentModerationKind {
  return r.moderation_kind ?? resolveCommunityCommentModerationKind(r);
}

/** L3 대상명 = 댓글 앞부분(공백 정리 12자). 본문이 비면 댓글 id 앞 8자 */
export function commentHardDeleteRetypeValue(r: Pick<CommunityCommentRow, "id" | "content">): string {
  const head = String(r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 12).trim();
  return head || formatAdminShortId(r.id);
}

type SheetAction = "edit" | "hide" | "delete" | "hard_delete";

/** 영구 삭제 막힘 사유 → 문구 키 */
const HARD_DELETE_ERROR_KEY: Record<string, MessageKey> = {
  not_deleted: "admin_info_share_cmt_err_not_deleted",
  too_recent: "admin_info_share_cmt_err_too_recent",
  open_reports: "admin_info_share_cmt_err_open_reports",
  has_replies: "admin_info_share_cmt_err_has_replies",
  audit_failed: "admin_info_share_cmt_err_audit_failed",
};

export function AdminCommunityCommentDetailSheet({
  commentId,
  canContent,
  noPermTitle,
  isSuperAdmin,
  topicNameOf,
  returnTo,
  onClose,
  onBanner,
  onChanged,
}: {
  commentId: string;
  canContent: boolean;
  noPermTitle?: string;
  isSuperAdmin: boolean;
  topicNameOf: (slug: string) => string;
  /** 원글로 갈 때 돌아올 주소 (지금 목록 주소) */
  returnTo: string;
  onClose: () => void;
  onBanner: (b: CommunityBanner) => void;
  /** 목록 다시 불러오기 */
  onChanged: () => void;
}) {
  const { t, language } = useI18n();
  const [row, setRow] = useState<CommunityCommentRow | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "gone" | "error">("loading");
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [revState, setRevState] = useState<"loading" | "ok" | "not_ready" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [action, setAction] = useState<SheetAction | null>(null);
  const [editText, setEditText] = useState("");

  useEffect(() => {
    let cancel = false;
    setLoadState("loading");
    setRevState("loading");
    void (async () => {
      const enc = encodeURIComponent(commentId);
      const [detail, revs] = await Promise.all([
        communityJsonFetch<{ comments?: CommunityCommentRow[] }>(`/api/admin/community/engine/comments?commentId=${enc}`),
        communityJsonFetch<{ ready?: boolean; revisions?: Revision[] }>(
          `/api/admin/community/engine/comments/${enc}/revisions`
        ),
      ]);
      if (cancel) return;
      if (!detail.ok) {
        setLoadState("error");
      } else {
        const found = (detail.json.comments ?? [])[0] ?? null;
        setRow(found);
        setLoadState(found ? "ok" : "gone");
      }
      if (!revs.ok) {
        setRevState("error");
      } else if (revs.json.ready === false) {
        setRevisions([]);
        setRevState("not_ready");
      } else {
        setRevisions(revs.json.revisions ?? []);
        setRevState("ok");
      }
    })();
    return () => {
      cancel = true;
    };
  }, [commentId, reloadKey]);

  const reloadDetail = useCallback(() => setReloadKey((n) => n + 1), []);

  const errorMessage = useCallback(
    (code: string, json: Record<string, unknown>): string => {
      if (code === "comment_revisions_not_ready") return t("admin_info_share_cmt_err_revisions_not_ready");
      if (code === "comment_too_long") return t("admin_info_share_cmt_err_too_long", { max: Number(json.max ?? 0) });
      if (code === "content_required") return t("admin_info_share_cmt_err_content_required");
      const hardKey = HARD_DELETE_ERROR_KEY[code];
      if (hardKey) return t(hardKey, { days: COMMUNITY_HARD_DELETE_MIN_DAYS });
      return communityPostErrorText(code, language);
    },
    [language, t]
  );

  const reportSuffix = (json: Record<string, unknown>): string => {
    const closed = Number(json.closedReportCount ?? 0);
    return [
      closed > 0 ? t("admin_info_share_cmt_reports_closed", { n: closed }) : "",
      json.reportWarning === true ? t("admin_info_share_cmt_report_warning") : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const submit = async (a: SheetAction, reason: string) => {
    if (!row) return { ok: false as const, status: 404, code: "not_found" };
    const enc = encodeURIComponent(row.id);
    if (a === "edit") {
      const r = await communityJsonFetch(`/api/admin/community/engine/comments/${enc}/content`, {
        method: "PATCH",
        body: { content: editText.trim(), expectedUpdatedAt: row.updated_at ?? "", reason },
      });
      if (!r.ok) return { ok: false as const, status: r.status, code: r.code, message: r.status === 409 ? undefined : errorMessage(r.code, r.json) };
      onBanner({ ok: true, message: t("admin_info_share_cmt_edit_done") });
      return { ok: true as const };
    }
    if (a === "hard_delete") {
      const r = await communityJsonFetch(`/api/admin/community/engine/comments/${enc}/hard-delete`, {
        method: "POST",
        body: { reason },
      });
      if (!r.ok) return { ok: false as const, status: r.status, code: r.code, message: r.status === 409 || r.status === 404 ? undefined : errorMessage(r.code, r.json) };
      onBanner({ ok: true, message: t("admin_info_share_cmt_hard_done") });
      return { ok: true as const };
    }
    const status = a === "hide" ? "hidden" : "deleted";
    const r = await communityJsonFetch(`/api/admin/community/engine/comments/${enc}`, {
      method: "PATCH",
      body: { status, expectedStatus: row.status ?? "active", reason },
    });
    if (!r.ok) return { ok: false as const, status: r.status, code: r.code, message: r.status === 409 ? undefined : errorMessage(r.code, r.json) };
    const label = t(a === "hide" ? "admin_community_comments_action_hide" : "admin_community_comments_action_delete");
    const suffix = reportSuffix(r.json);
    onBanner({
      ok: true,
      message: [t("admin_community_comments_bulk_done", { n: 1, label }), suffix].filter(Boolean).join(" · "),
    });
    return { ok: true as const };
  };

  if (action && row) {
    const content = String(row.content ?? "");
    const summary = [
      {
        label: t("admin_community_comments_row_content"),
        value: t("admin_community_comments_row_quote", { text: content.slice(0, 60) }),
      },
      { label: t("admin_info_share_cmt_field_status"), value: t(COMMENT_MODERATION_BADGE[commentModerationKindOf(row)].key) },
    ];
    const titleKey: Record<SheetAction, MessageKey> = {
      edit: "admin_info_share_cmt_edit_title",
      hide: "admin_community_comments_action_hide",
      delete: "admin_community_comments_action_delete",
      hard_delete: "admin_info_share_cmt_hard_title",
    };
    const title =
      action === "hide" || action === "delete"
        ? t("admin_community_comments_sheet_title", { action: t(titleKey[action]) })
        : t(titleKey[action]);
    const editTrim = editText.trim();
    return (
      <CommunityActionSheet
        moderationReasons
        title={title}
        rows={summary}
        notice={
          action === "edit"
            ? t("admin_info_share_cmt_edit_notice")
            : action === "hide"
              ? t("admin_community_comments_notice_hide")
              : action === "delete"
                ? t("admin_community_comments_notice_delete")
                : t("admin_info_share_cmt_hard_notice", { days: COMMUNITY_HARD_DELETE_MIN_DAYS })
        }
        reason={{ minLength: 2, placeholder: t("admin_community_comments_reason_placeholder") }}
        retypeValue={action === "hard_delete" ? commentHardDeleteRetypeValue(row) : undefined}
        ready={action !== "edit" || (editTrim.length > 0 && editTrim !== content.trim())}
        destructive={action === "delete" || action === "hard_delete"}
        confirmLabel={
          action === "edit"
            ? t("admin_info_share_cmt_btn_edit")
            : action === "hide"
              ? t("admin_info_share_cmt_btn_hide")
              : action === "delete"
                ? t("admin_info_share_cmt_btn_delete")
                : t("admin_info_share_cmt_btn_hard_delete")
        }
        onSubmit={(reason) => submit(action, reason)}
        onClose={() => setAction(null)}
        onSettled={(k) => {
          const was = action;
          setAction(null);
          if (k === "stale") onBanner({ ok: false, code: t("admin_community_post_stale") });
          onChanged();
          if (was === "hard_delete" && k === "done") {
            onClose();
            return;
          }
          reloadDetail();
        }}
      >
        {action === "edit" ? (
          <label className="block">
            <span className="block sam-text-helper font-medium text-sam-fg">{t("admin_info_share_cmt_edit_label")}</span>
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              rows={5}
              className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[14px] text-sam-fg"
              data-admin-comment-edit-input="1"
            />
          </label>
        ) : null}
      </CommunityActionSheet>
    );
  }

  const status = String(row?.status ?? "");
  const kind = row ? commentModerationKindOf(row) : "active";
  const pid = String(row?.post_id ?? "");
  const reportCount = Number(row?.report_count ?? 0);
  const isReply = row ? row.kind === "reply" || Boolean(String(row.parent_id ?? "").trim()) : false;
  const ready = loadState === "ok" && row !== null;
  const editDisabled = !ready || !canContent;
  const hideDisabled = !ready || !canContent || status !== "active";
  const deleteDisabled = !ready || !canContent || status === "deleted";
  const hardDisabled = !ready || !isSuperAdmin || status !== "deleted";
  const field = (labelKey: MessageKey, value: ReactNode) => (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2">
      <dt className="text-sam-muted">{t(labelKey)}</dt>
      <dd className="min-w-0 text-sam-fg [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );

  const footer = (
    <div data-admin-comment-sheet-footer="1">
      <AdminFormSheetSaveBar
        onCancel={onClose}
        cancelLabel={t("admin_info_share_cmt_btn_close")}
        actions={
          <>
          <AdminActionButton
            variant="secondary"
            disabled={editDisabled}
            title={!canContent ? noPermTitle : undefined}
            onClick={() => {
              setEditText(String(row?.content ?? ""));
              setAction("edit");
            }}
          >
            {t("admin_info_share_cmt_btn_edit")}
          </AdminActionButton>
          <AdminActionButton
            variant="warning"
            disabled={hideDisabled}
            title={!canContent ? noPermTitle : ready && status !== "active" ? t("admin_info_share_cmt_already_hidden") : undefined}
            onClick={() => setAction("hide")}
          >
            {t("admin_info_share_cmt_btn_hide")}
          </AdminActionButton>
          <AdminActionButton
            variant="danger"
            disabled={deleteDisabled}
            title={!canContent ? noPermTitle : ready && status === "deleted" ? t("admin_info_share_cmt_already_deleted") : undefined}
            onClick={() => setAction("delete")}
          >
            {t("admin_info_share_cmt_btn_delete")}
          </AdminActionButton>
          <AdminActionButton
            variant="danger"
            disabled={hardDisabled}
            title={
              !isSuperAdmin
                ? t("admin_info_share_cmt_hard_delete_super_only")
                : ready && status !== "deleted"
                  ? t("admin_info_share_cmt_hard_delete_only_deleted")
                  : undefined
            }
            onClick={() => setAction("hard_delete")}
            data-admin-comment-hard-delete="1"
          >
            {t("admin_info_share_cmt_btn_hard_delete")}
          </AdminActionButton>
          </>
        }
      />
    </div>
  );

  return (
    <AdminFormSheet title={t("admin_info_share_cmt_detail_title")} onClose={onClose} footer={footer}>
      <div className="space-y-4" data-admin-comment-detail-sheet={commentId}>
        {loadState === "loading" ? (
          <p className="sam-text-body text-sam-muted">{t("admin_info_share_cmt_detail_loading")}</p>
        ) : loadState === "gone" ? (
          <p className="sam-text-body text-sam-muted">{t("admin_info_share_cmt_detail_gone")}</p>
        ) : loadState === "error" || !row ? (
          <div className="flex items-center gap-2">
            <p className="sam-text-body text-sam-danger">{t("admin_info_share_cmt_detail_failed")}</p>
            <AdminActionButton size="sm" variant="secondary" onClick={reloadDetail}>
              {t("admin_info_share_cmt_retry")}
            </AdminActionButton>
          </div>
        ) : (
          <>
            <div>
              <p className="mb-1 sam-text-helper font-medium text-sam-muted">{t("admin_info_share_cmt_field_content")}</p>
              <p className="whitespace-pre-wrap rounded-ui-rect border border-sam-border bg-sam-app p-3 sam-text-body text-sam-fg [overflow-wrap:anywhere]">
                {String(row.content ?? "") || "—"}
              </p>
            </div>
            <dl className="space-y-2 sam-text-body">
              {field(
                "admin_info_share_cmt_field_kind",
                <AdminToneBadge tone={isReply ? "progress" : "neutral"}>
                  {isReply ? t("admin_community_target_type_reply") : t("admin_community_target_type_comment")}
                </AdminToneBadge>
              )}
              {isReply && row.parent_content_preview
                ? field("admin_info_share_cmt_field_parent", <span className="text-sam-muted">{row.parent_content_preview}</span>)
                : null}
              {field(
                "admin_info_share_cmt_field_author",
                <CommunityAuthorCell userId={row.user_id} nickname={row.author_nickname ?? row.author_label} handle={row.author_username} />
              )}
              {field(
                "admin_info_share_cmt_field_post",
                pid ? (
                  <span className="flex flex-col">
                    <Link
                      href={communityDetailHref(`${COMMUNITY_POSTS_LIST_PATH}/${encodeURIComponent(pid)}`, returnTo)}
                      className="font-medium text-sam-info hover:underline"
                    >
                      {String(row.post_title ?? "").trim() || t("admin_community_comments_no_title")}
                    </Link>
                    {row.topic_slug ? <span className="sam-text-xxs text-sam-muted">{topicNameOf(row.topic_slug)}</span> : null}
                  </span>
                ) : (
                  "—"
                )
              )}
              {field(
                "admin_info_share_cmt_field_status",
                <span className="flex flex-col gap-1">
                  <AdminToneBadge tone={COMMENT_MODERATION_BADGE[kind].tone}>{t(COMMENT_MODERATION_BADGE[kind].key)}</AdminToneBadge>
                  {kind === "deleted_by_author" ? (
                    <span className="sam-text-xxs text-sam-muted">{t("admin_community_comments_handled_by_author")}</span>
                  ) : row.moderator_label ? (
                    <span className="sam-text-xxs text-sam-muted">
                      {t("admin_community_comments_handled_by", { name: row.moderator_label })}
                      {row.moderated_at ? <> · <CommunityTimeCell iso={row.moderated_at} absolute /></> : null}
                      {row.moderation_reason ? <span className="block">{row.moderation_reason}</span> : null}
                    </span>
                  ) : null}
                </span>
              )}
              {field(
                "admin_info_share_cmt_field_reports",
                reportCount > 0 ? (
                  <Link
                    href={`/admin/community/reports?targetId=${encodeURIComponent(row.id)}`}
                    className="font-semibold text-sam-warning hover:underline"
                  >
                    {t("admin_community_comments_reports_open_total", { open: Number(row.open_report_count ?? 0), total: reportCount })}
                  </Link>
                ) : (
                  <span className="text-sam-muted">0</span>
                )
              )}
              {field("admin_info_share_cmt_field_created", <CommunityTimeCell iso={row.created_at} absolute />)}
              {field("admin_info_share_cmt_field_updated", <CommunityTimeCell iso={row.updated_at} absolute />)}
            </dl>
          </>
        )}

        <section data-admin-comment-revisions={revState}>
          <h3 className="mb-2 sam-text-helper font-semibold text-sam-fg">{t("admin_info_share_cmt_revisions_title")}</h3>
          {revState === "loading" ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_info_share_cmt_detail_loading")}</p>
          ) : revState === "not_ready" ? (
            <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-warning">
              {t("admin_info_share_cmt_revisions_not_ready")}
            </p>
          ) : revState === "error" ? (
            <p className="sam-text-helper text-sam-danger">{t("admin_info_share_cmt_revisions_failed")}</p>
          ) : revisions.length === 0 ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_info_share_cmt_revisions_empty")}</p>
          ) : (
            <ol className="space-y-2">
              {revisions.map((rv) => (
                <li key={rv.id} className="rounded-ui-rect border border-sam-border p-3 sam-text-helper">
                  <p className="text-sam-muted">
                    {rv.editor_label ?? "—"} · <CommunityTimeCell iso={rv.created_at} absolute />
                  </p>
                  {rv.reason ? <p className="mt-1 text-sam-fg">{t("admin_info_share_cmt_revision_reason", { reason: rv.reason })}</p> : null}
                  <p className="mt-2 text-sam-muted">{t("admin_info_share_cmt_revision_before")}</p>
                  <p className="whitespace-pre-wrap text-sam-fg [overflow-wrap:anywhere]">{rv.prev_content ?? "—"}</p>
                  <p className="mt-2 text-sam-muted">{t("admin_info_share_cmt_revision_after")}</p>
                  <p className="whitespace-pre-wrap text-sam-fg [overflow-wrap:anywhere]">{rv.new_content ?? "—"}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </AdminFormSheet>
  );
}
