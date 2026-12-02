"use client";

/**
 * 커뮤니티 댓글 (설계 §C-7 · §C-0-1 목록 화면 틀).
 * 탭(공개/관리자 숨김/삭제됨/신고 있음/전체) · 검색(내용·작성자 닉네임·ID) · 카테고리 · 유형(댓글/답글) · 작성자 · 게시글 · 기간(PHT) — 모두 URL.
 * 필터 바 = `CommunityFilterBar`(AdminFilterBar) · 페이지 = `CommunityListPagination`(20/50/100, URL size).
 * 상태 select 즉시 반영 없음 (C-18). 버튼: 숨기기 L2 · 다시 공개 L1 · 삭제 L2 — expectedStatus(CAS)+사유 전송.
 * 답글은 부모 댓글을 함께 보여 준다. 삭제는 상태 변경만(복구 가능).
 * 정보 공유 어드민 3단계 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C4·C5·C6 · §5-4 「댓글」):
 * - 행을 누르면 같은 화면에서 댓글 상세 시트(`AdminCommunityCommentDetailSheet`) — 주소 `?commentId=` 를 replaceState 로 남기고,
 *   그 주소로 들어오면 목록에 없는 댓글도 시트가 연다. 시트: 닫기 / 댓글 수정(L2) · 숨기기(경고 L2) · 삭제(위험 L2) · 영구 삭제(위험 L3).
 * - 2건 이상 일괄 숨기기·다시 공개/복구·삭제 = 서버 1회(`engine/comments/bulk`) · 결과 배너 「성공 n · 실패 m」 · 열린 신고 함께 처리 건수.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { buildCommunityCommentPath } from "@/lib/community/share/community-share-url";
import { useAdminMe } from "@/hooks/useAdminMe";
import {
  AdminManagementSelectionCheckbox,
  AdminManagementSurfaceRoot,
  useAdminManagementSelection,
} from "@/components/admin/management";
import { COMMUNITY_COMMENT_ENTITY_ACTION_POLICY, isBulkActionAllowed } from "@/lib/admin/management";
import {
  COMMUNITY_TD,
  CommunityActionSheet,
  CommunityAuthorCell,
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListBody,
  CommunityListPagination,
  CommunityListShell,
  CommunitySelect,
  CommunityTable,
  CommunityTabs,
  CommunityTimeCell,
  communityDetailHref,
  useCommunityListQuery,
  useCommunityQueryState,
  type CommunityListLoadState,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { adminCommunityLabel } from "@/lib/admin/status-labels/community-status-labels";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import {
  communityAdminListPeriodParams,
  parseCommunityAdminPeriod,
} from "@/lib/admin/community-admin/community-admin-period";
import {
  COMMUNITY_POSTS_LIST_PATH,
  communityJsonFetch,
  communityPostErrorText,
  useCommunityTopicOptions,
  useTopicNameOf,
  type CommunityBanner,
} from "@/components/admin/community/posts/community-post-admin-shared";
import {
  AdminCommunityCommentDetailSheet,
  COMMENT_MODERATION_BADGE as MODERATION_BADGE,
  commentModerationKindOf as moderationKindOf,
  type CommunityCommentRow,
} from "@/components/admin/community/comments/AdminCommunityCommentDetailSheet";

/** ids = 고른 댓글 · allResults = 「검색 결과 n건 전체」(서버가 같은 조건으로 다시 셈 · 재감사 14) */
type Action = { kind: "hide" | "restore" | "delete"; ids: string[]; allResults?: boolean };

/** 서버 일괄 한 번의 상한 — `engine/comments/bulk` MAX_BATCH 와 같다 */
const COMMENT_BULK_MAX = 100;

const TABS = [
  { value: "active", labelKey: "admin_community_comments_tab_active" },
  { value: "hidden", labelKey: "admin_community_comments_tab_hidden" },
  { value: "deleted", labelKey: "admin_community_comments_tab_deleted" },
  { value: "reported", labelKey: "admin_community_comments_tab_reported" },
  { value: "all", labelKey: "admin_community_comments_tab_all" },
] as const;

/** 조회 조건 추가 키 (URL) — 탭(`tab`)과 옛 딥링크 키(`status`·`reported`)는 탭 쪽이 관리 */
/** `commentId` 는 목록 조건이 아니라 상세 시트 주소(3단계 C4) — 여기서 빼고 직접 읽는다 */
const COMMENT_EXTRAS = ["topicSlug", "type", "userId", "postId"] as const;

const NEXT_STATUS: Record<Action["kind"], "hidden" | "active" | "deleted"> = {
  hide: "hidden",
  restore: "active",
  delete: "deleted",
};
const ACTION_LABEL: Record<Action["kind"], MessageKey> = {
  hide: "admin_community_comments_action_hide",
  restore: "admin_community_comments_action_restore",
  delete: "admin_community_comments_action_delete",
};

export function AdminCommunityCommentsPage() {
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  const { sp: searchParams, set } = useCommunityQueryState();
  const lq = useCommunityListQuery({ extras: COMMENT_EXTRAS });
  const { selfHref } = lq;
  const page = lq.query.page;
  const pageSize = lq.query.size;
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canContent = !meLoading && communityAreaAllowed(permissions, "content", isSuperAdmin);
  const noPermTitle = canContent ? undefined : tr("admin_community_comments_no_perm");
  const policy = COMMUNITY_COMMENT_ENTITY_ACTION_POLICY;
  const { topics } = useCommunityTopicOptions();
  const topicNameOf = useTopicNameOf(topics);

  const commentId = searchParams.get("commentId") ?? "";
  const typeFilter = searchParams.get("type") ?? "";
  const reportedParam = searchParams.get("reported") ?? "";
  const tabParam = searchParams.get("tab") ?? "";
  const statusParam = searchParams.get("status") ?? "";
  const tab = TABS.some((t) => t.value === tabParam)
    ? tabParam
    : reportedParam === "only"
      ? "reported"
      : ["active", "hidden", "deleted"].includes(statusParam)
        ? statusParam
        : "all";
  const qParam = lq.query.q;
  const postId = lq.query.extras.postId;
  const topicSlug = lq.query.extras.topicSlug;
  const userId = lq.query.extras.userId;
  const from = lq.query.from;
  const to = lq.query.to;
  const period = lq.legacyPeriod;

  const [rows, setRows] = useState<CommunityCommentRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  /** 탭별 건수 — 목록을 불러올 때마다 함께 받는다 (정보 공유 단독 운영 2단계 · 탭 건수 표준) */
  const [tabCounts, setTabCounts] = useState<Record<string, number | null> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(null);
  const [topicFilterTruncated, setTopicFilterTruncated] = useState(false);
  const [banner, setBanner] = useState<CommunityBanner>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  /** 선택 범위 = 탭·조건 (쪽·쪽 크기는 빼서 쪽을 넘겨도 선택 유지 — 게시글 목록과 같은 방식 · 재감사 14) */
  const queryScopeKey = [tab, qParam, typeFilter, postId, topicSlug, userId, period, from, to].join("|");
  const selectableIds = useMemo(() => rows.map((r) => r.id).filter(Boolean), [rows]);
  const selection = useAdminManagementSelection({ queryScopeKey, selectableIds });
  /** 쪽을 넘겨 고른 댓글 — 같은 조건에서 본 행(상태·내용)을 모아 둔다 (조건이 바뀌면 버림) */
  const [known, setKnown] = useState<{ scope: string; rows: Map<string, CommunityCommentRow> }>(() => ({ scope: "", rows: new Map() }));
  /** 「검색 결과 n건 전체 선택」 — 켠 조건과 지금 조건이 같을 때만 유효 */
  const [allResultsScope, setAllResultsScope] = useState<string | null>(null);
  const allResults = allResultsScope === queryScopeKey && !!total;
  const reload = useCallback(() => setReloadKey((n) => n + 1), []);

  const apiQuery = useMemo(() => {
    const q = new URLSearchParams({
      limit: String(pageSize),
      offset: String((page - 1) * pageSize),
    });
    if (qParam) q.set("q", qParam);
    if (postId) q.set("postId", postId);
    if (topicSlug) q.set("topicSlug", topicSlug);
    if (userId) q.set("userId", userId);
    if (tab === "reported") q.set("reported", "only");
    else if (tab !== "all") q.set("status", tab);
    // 탭 건수는 조회할 때마다 같은 필터로 함께 받는다(옛 숫자를 남기지 않음)
    q.set("tabCounts", "1");
    if (typeFilter === "comment" || typeFilter === "reply") q.set("type", typeFilter);
    // 기간: 마닐라 날짜 경계를 공용 파서로 UTC 로 바꿔 넘긴다 (브라우저 시간대·new Date("YYYY-MM-DD") 사용 안 함)
    const periodParams = communityAdminListPeriodParams({ period, from, to });
    if (periodParams.period !== "all") {
      const range = parseCommunityAdminPeriod(periodParams);
      if (range.ok && range.fromIso && range.toIso) {
        q.set("createdFrom", range.fromIso);
        q.set("createdTo", new Date(Date.parse(range.toIso) - 1).toISOString());
      }
    }
    return q.toString();
  }, [qParam, postId, topicSlug, userId, tab, typeFilter, period, from, to, page, pageSize]);

  /** 「검색 결과 전체」 일괄 대상 = 목록과 같은 조회 문자열(쪽·건수 요청만 뺌, 기간은 이미 절대 시각) + 화면이 본 건수 */
  const filterQuery = useMemo(() => {
    const sp = new URLSearchParams(apiQuery);
    sp.delete("limit");
    sp.delete("offset");
    sp.delete("tabCounts");
    return sp.toString();
  }, [apiQuery]);

  useEffect(() => {
    let cancel = false;
    const scopeAtFetch = queryScopeKey;
    setLoading(true);
    void (async () => {
      const r = await communityJsonFetch<{
        comments?: CommunityCommentRow[];
        total?: number | null;
        topicFilterTruncated?: boolean;
        tabCounts?: Record<string, number | null>;
      }>(
        `/api/admin/community/engine/comments?${apiQuery}`
      );
      if (cancel) return;
      if (!r.ok) {
        // 실패해도 직전 목록은 지우지 않는다 (지시서 §8-5)
        setLoadErr({ code: r.code, status: r.status });
        setTabCounts(null);
      } else {
        const list = r.json.comments ?? [];
        setLoadErr(null);
        setRows(list);
        setTotal(typeof r.json.total === "number" ? r.json.total : null);
        setTabCounts(r.json.tabCounts ?? null);
        setTopicFilterTruncated(r.json.topicFilterTruncated === true);
        setKnown((prev) => {
          const m = new Map(prev.scope === scopeAtFetch ? prev.rows : []);
          for (const row of list) if (row.id) m.set(row.id, row);
          return { scope: scopeAtFetch, rows: m };
        });
      }
      setLoading(false);
    })();
    return () => {
      cancel = true;
    };
    // queryScopeKey 는 apiQuery 에서 나온 값(같은 입력) — 따로 의존하지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiQuery, reloadKey, lq.refreshKey]);

  const knownRows = useMemo(
    () => (known.scope === queryScopeKey ? known.rows : new Map<string, CommunityCommentRow>()),
    [known, queryScopeKey]
  );
  const clearSelection = useCallback(() => {
    setAllResultsScope(null);
    selection.clear();
  }, [selection]);

  /** 주소로 들어온 댓글(딥링크)만 목록에서 한 번 강조 — 행을 눌러 시트를 연 경우는 스크롤하지 않는다 */
  const [deepLinkCommentId] = useState(commentId);
  useEffect(() => {
    if (!deepLinkCommentId || loading) return;
    const el = rowRefs.current[deepLinkCommentId];
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("bg-sam-warning-soft");
    const timeoutId = window.setTimeout(() => el.classList.remove("bg-sam-warning-soft"), 2500);
    return () => window.clearTimeout(timeoutId);
  }, [deepLinkCommentId, loading, rows]);

  /** 열린 신고 함께 처리 건수·신고 종결 경고 (C5) — 결과 배너 뒤에 붙인다 */
  const reportSuffix = useCallback(
    (json: Record<string, unknown>) =>
      [
        Number(json.closedReportCount ?? 0) > 0
          ? tr("admin_info_share_cmt_reports_closed", { n: Number(json.closedReportCount) })
          : "",
        json.reportWarning === true ? tr("admin_info_share_cmt_report_warning") : "",
      ].filter(Boolean),
    [tr]
  );

  const runAction = useCallback(
    async (a: Action, reason: string) => {
      const status = NEXT_STATUS[a.kind];
      const label = tr(ACTION_LABEL[a.kind]);
      const targets = a.allResults ? [] : a.ids.map((id) => knownRows.get(id)).filter((r): r is CommunityCommentRow => Boolean(r));
      if (!a.allResults && targets.length === 1) {
        // 한 건: 단건 PATCH — 충돌(409)이면 시트가 「다른 관리자가 먼저」로 정리한다
        const r = targets[0];
        const res = await communityJsonFetch(`/api/admin/community/engine/comments/${encodeURIComponent(r.id)}`, {
          method: "PATCH",
          body: { status, expectedStatus: r.status ?? "active", ...(reason ? { reason } : {}) },
        });
        if (!res.ok) {
          if (res.code === "author_deleted_not_restorable") {
            return { ok: false as const, status: 400, code: res.code, message: tr("admin_community_comments_no_restore") };
          }
          return { ok: false as const, status: res.status, code: res.code, message: res.status === 409 ? undefined : communityPostErrorText(res.code, language) };
        }
        setBanner({
          ok: true,
          message: [tr("admin_community_comments_bulk_done", { n: 1, label }), ...reportSuffix(res.json)].join(" · "),
        });
        clearSelection();
        reload();
        return { ok: true as const };
      }
      // 여러 건·검색 결과 전체: 서버 1회 (C6) — 댓글마다 조건부 상태 변경·같은 부수효과, 결과 집계만 받는다
      const res = await communityJsonFetch<{
        total?: number;
        okCount?: number;
        failed?: Array<{ id: string; code: string }>;
        closedReportCount?: number;
        reportWarning?: boolean;
      }>("/api/admin/community/engine/comments/bulk", {
        method: "POST",
        body: {
          status,
          ...(a.allResults
            ? { filterQuery, expectedTotal: total ?? 0 }
            : { items: targets.map((r) => ({ id: r.id, expectedStatus: r.status ?? "active" })) }),
          ...(reason ? { reason } : {}),
        },
      });
      if (!res.ok) {
        if (res.code === "stale_selection") {
          // 목록이 바뀌었다 — 아무것도 처리되지 않음. 선택을 풀고 새 목록으로 다시 확인하게 한다
          setAllResultsScope(null);
          reload();
          return { ok: false as const, status: 409, code: res.code, message: tr("admin_info_share_bulk_stale_selection") };
        }
        if (res.code === "too_many") {
          return {
            ok: false as const,
            status: 400,
            code: res.code,
            message: tr("admin_info_share_posts_too_many", { total: Number(res.json.total ?? total ?? 0), max: Number(res.json.max ?? COMMENT_BULK_MAX) }),
          };
        }
        return { ok: false as const, status: res.status, code: res.code, message: communityPostErrorText(res.code, language) };
      }
      const failed = res.json.failed ?? [];
      const okCount = Number(res.json.okCount ?? 0);
      const countOf = (code: string) => failed.filter((f) => f.code === code).length;
      const suffix = reportSuffix(res.json as Record<string, unknown>);
      if (failed.length === 0) {
        setBanner({
          ok: true,
          message: [tr("admin_community_comments_bulk_done", { n: okCount, label }), ...suffix].join(" · "),
        });
      } else {
        const parts = [
          countOf("not_found") ? tr("admin_info_share_cmt_fail_not_found", { n: countOf("not_found") }) : "",
          countOf("conflict") ? tr("admin_community_comments_bulk_stale", { n: countOf("conflict") }) : "",
          countOf("author_deleted_not_restorable")
            ? tr("admin_community_comments_bulk_author_deleted_skipped", { n: countOf("author_deleted_not_restorable") })
            : "",
          countOf("update_failed") ? tr("admin_info_share_cmt_fail_update", { n: countOf("update_failed") }) : "",
        ].filter(Boolean);
        setBanner({
          ok: false,
          code: [tr("admin_info_share_cmt_bulk_result", { label, ok: okCount, fail: failed.length }), ...parts, ...suffix].join(" · "),
        });
      }
      clearSelection();
      reload();
      return { ok: true as const };
    },
    [clearSelection, filterQuery, knownRows, language, reload, reportSuffix, total, tr]
  );

  /** 상세 시트 열기·닫기 — 주소 `?commentId=` 를 replaceState 로 남긴다 (게시글 상세 댓글 탭이 이 주소로 연다) */
  const setSheetCommentId = useCallback((id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("commentId", id);
    else url.searchParams.delete("commentId");
    window.history.replaceState(null, "", url);
  }, []);

  const n = allResults ? (total ?? 0) : selection.selectedCount;
  const canSelectAllResults = !allResults && selection.selectedCount > 0 && typeof total === "number" && total > selection.selectedCount && !loading;
  const overBulkMax = typeof total === "number" && total > COMMENT_BULK_MAX;
  const bulkIds = () => [...selection.selected];
  const postTitleChip = postId ? String(rows.find((r) => r.post_id === postId)?.post_title ?? "").trim() || tr("admin_community_comments_selected_post") : "";
  const authorChip = userId ? String(rows.find((r) => r.user_id === userId)?.author_label ?? "").trim() || tr("admin_community_comments_selected_author") : "";

  const chip = (label: string, onClear: () => void) => (
    <span className="flex items-center gap-1 rounded-full border border-sam-border bg-sam-app px-2.5 py-1 text-[12px] text-sam-fg">
      {label}
      <AdminActionButton variant="quiet" size="sm" className="ml-1 h-auto! px-1!" onClick={onClear}>
        {tr("admin_community_comments_filter_clear")}
      </AdminActionButton>
    </span>
  );

  const filterBar = (
    <CommunityFilterBar lq={lq} searchPlaceholder={tr("admin_community_comments_search_placeholder")} pending={loading}>
      <CommunityFilterField label={tr("admin_community_comments_filter_topic")}>
        <CommunitySelect
          value={topicSlug}
          onChange={(v) => lq.setExtra("topicSlug", v)}
          options={[
            { value: "", label: tr("admin_community_comments_all_topics") },
            ...topics.map((t) => ({ value: t.slug, label: t.name })),
            ...(topicSlug && !topics.some((t) => t.slug === topicSlug) ? [{ value: topicSlug, label: topicSlug }] : []),
          ]}
        />
      </CommunityFilterField>
      <CommunityFilterField label={tr("admin_community_comments_filter_kind")}>
        <CommunitySelect
          value={typeFilter}
          onChange={(v) => lq.setExtra("type", v)}
          options={[
            { value: "", label: tr("admin_community_comments_tab_all") },
            { value: "comment", label: tr("admin_community_target_type_comment") },
            { value: "reply", label: tr("admin_community_target_type_reply") },
          ]}
        />
      </CommunityFilterField>
      {postId ? chip(tr("admin_community_comments_chip_post", { title: postTitleChip.slice(0, 24) }), () => lq.setExtra("postId", "")) : null}
      {userId ? chip(tr("admin_community_comments_chip_author", { name: authorChip }), () => lq.setExtra("userId", "")) : null}
    </CommunityFilterBar>
  );

  const rowButtons = (r: CommunityCommentRow) => {
    const status = String(r.status ?? "active");
    const kind = moderationKindOf(r);
    const pid = String(r.post_id ?? "");
    return (
      <span className="flex flex-wrap gap-1">
        {status === "active" ? (
          <AdminActionButton
            variant="warning"
            size="sm"
            disabled={!canContent}
            title={noPermTitle}
            onClick={() => setAction({ kind: "hide", ids: [r.id] })}
          >
            {tr("admin_community_comments_row_hide")}
          </AdminActionButton>
        ) : kind === "deleted_by_author" ? (
          // 작성자가 지운 댓글은 되살리지 않는다 (감사 L16)
          <AdminToneBadge tone="neutral">{tr("admin_community_comments_no_restore")}</AdminToneBadge>
        ) : (
          <AdminActionButton
            variant="secondary"
            size="sm"
            disabled={!canContent}
            title={noPermTitle}
            onClick={() => setAction({ kind: "restore", ids: [r.id] })}
          >
            {tr(status === "deleted" ? "admin_community_postd_restore_btn" : "admin_community_comments_row_restore")}
          </AdminActionButton>
        )}
        {status !== "deleted" ? (
          // 삭제 = 상태 변경(「복구」로 되돌릴 수 있음) · CTA 표준 §C-0-2 위험 색 (정보 공유 단독 운영 2단계)
          <AdminActionButton
            variant="danger"
            size="sm"
            disabled={!canContent}
            title={noPermTitle}
            onClick={() => setAction({ kind: "delete", ids: [r.id] })}
            data-admin-mgmt-row-soft-delete="1"
          >
            {tr("admin_community_comments_row_delete")}
          </AdminActionButton>
        ) : null}
        {pid ? (
          <a
            href={buildCommunityCommentPath(pid, r.id)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-ui-rect border border-sam-border px-2 py-1 text-[12px] text-sam-info hover:underline"
          >
            {tr("admin_community_comments_open_in_app")}
          </a>
        ) : null}
      </span>
    );
  };

  const listState: CommunityListLoadState = loadErr
    ? { status: "error", data: total === null && rows.length === 0 ? null : rows, code: loadErr.code, httpStatus: loadErr.status }
    : loading
      ? { status: "loading", data: total === null && rows.length === 0 ? null : rows }
      : { status: "ok", data: rows };
  const body: ReactNode = (
    <CommunityListBody
      state={listState}
      empty={rows.length === 0}
      lq={lq}
      onRetry={reload}
      emptyMessage={tr("admin_community_comments_list_empty")}
      filteredEmptyMessage={tr("admin_community_comments_filtered_empty")}
    >
      <CommunityTable head={[
          "",
          tr("admin_community_comments_th_type"),
          tr("admin_community_comments_col_comment"),
          tr("admin_community_comments_th_post"),
          tr("admin_community_comments_col_author"),
          tr("admin_community_comments_col_status"),
          tr("admin_community_comments_th_reports"),
          tr("admin_community_comments_col_created"),
          "",
        ]}>
        {rows.map((r) => {
          const id = r.id;
          const pid = String(r.post_id ?? "");
          const content = String(r.content ?? "");
          const kind = r.kind === "reply" || Boolean(String(r.parent_id ?? "").trim()) ? "reply" : "comment";
          const reportCount = Number(r.report_count ?? 0);
          return (
            <tr
              key={id}
              ref={(el) => {
                rowRefs.current[id] = el;
              }}
              className={`cursor-pointer border-b border-sam-border-soft transition-colors duration-500 hover:bg-sam-app ${
                commentId === id ? "bg-sam-app" : ""
              }`}
              data-comment-id={id}
              data-comment-kind={kind}
              onClick={(e) => {
                // 행 안의 링크·버튼·체크박스는 그대로 — 나머지 칸을 누르면 상세 시트
                if ((e.target as HTMLElement).closest("a,button,input,label,select,textarea")) return;
                setSheetCommentId(id);
              }}
            >
              <td className={COMMUNITY_TD}>
                <AdminManagementSelectionCheckbox
                  role="row"
                  checked={allResults || selection.isSelected(id)}
                  onToggle={() => {
                    setAllResultsScope(null);
                    selection.toggleRow(id);
                  }}
                  aria-label={tr("admin_community_comments_select_aria", { text: content.slice(0, 24) })}
                />
              </td>
              <td className={COMMUNITY_TD}>
                <AdminToneBadge tone={kind === "reply" ? "progress" : "neutral"}>
                  {kind === "reply" ? tr("admin_community_target_type_reply") : tr("admin_community_target_type_comment")}
                </AdminToneBadge>
              </td>
              <td className={`${COMMUNITY_TD} max-w-[22rem]`}>
                {kind === "reply" && r.parent_content_preview ? (
                  <p className="mb-1 line-clamp-1 text-[12px] text-sam-muted" title={r.parent_content_preview}>
                    {tr("admin_community_comments_parent_preview", { text: r.parent_content_preview })}
                  </p>
                ) : null}
                <AdminActionButton
                  variant="ghost"
                  size="sm"
                  className="block! h-auto! w-full! px-0! py-0! text-left! font-normal!"
                  aria-label={tr("admin_info_share_cmt_open_detail_aria", { text: content.slice(0, 24) })}
                  onClick={() => setSheetCommentId(id)}
                  data-admin-comment-open-detail="1"
                >
                  <span className="line-clamp-3 whitespace-pre-wrap text-sam-fg" title={content}>
                    {content || "—"}
                  </span>
                </AdminActionButton>
              </td>
              <td className={`${COMMUNITY_TD} max-w-[14rem]`}>
                {pid ? (
                  <Link
                    href={communityDetailHref(`${COMMUNITY_POSTS_LIST_PATH}/${encodeURIComponent(pid)}`, selfHref)}
                    className="line-clamp-2 font-medium text-sam-info hover:underline"
                  >
                    {String(r.post_title ?? "").trim() || tr("admin_community_comments_no_title")}
                  </Link>
                ) : (
                  "—"
                )}
                {r.topic_slug ? <span className="block text-[12px] text-sam-muted">{topicNameOf(r.topic_slug)}</span> : null}
              </td>
              <td className={COMMUNITY_TD}>
                <CommunityAuthorCell userId={r.user_id} nickname={r.author_nickname ?? r.author_label} handle={r.author_username} />
              </td>
              <td className={COMMUNITY_TD}>
                <AdminToneBadge tone={MODERATION_BADGE[moderationKindOf(r)].tone}>
                  {tr(MODERATION_BADGE[moderationKindOf(r)].key)}
                </AdminToneBadge>
                {moderationKindOf(r) === "deleted_by_author" ? (
                  <span className="mt-1 block text-[12px] text-sam-muted">{tr("admin_community_comments_handled_by_author")}</span>
                ) : moderationKindOf(r) !== "active" || r.moderator_label ? (
                  <span className="mt-1 block text-[12px] text-sam-muted">
                    {r.moderator_label ? tr("admin_community_comments_handled_by", { name: r.moderator_label }) : null}
                    {r.moderated_at ? <> · <CommunityTimeCell iso={r.moderated_at} /></> : null}
                    {r.moderation_reason ? <span className="block">{r.moderation_reason}</span> : null}
                  </span>
                ) : null}
              </td>
              <td className={`${COMMUNITY_TD} tabular-nums`}>
                {reportCount > 0 ? (
                  <Link
                    href={`/admin/community/reports?targetId=${encodeURIComponent(id)}`}
                    className="font-semibold text-sam-warning hover:underline"
                  >
                    {tr("admin_community_comments_reports_open_total", {
                      open: Number(r.open_report_count ?? 0),
                      total: reportCount,
                    })}
                  </Link>
                ) : (
                  <span className="text-sam-muted">0</span>
                )}
              </td>
              <td className={COMMUNITY_TD}>
                <CommunityTimeCell iso={r.created_at} />
              </td>
              <td className={COMMUNITY_TD}>{rowButtons(r)}</td>
            </tr>
          );
        })}
      </CommunityTable>
    </CommunityListBody>
  );

  /** CSV 내보내기 — 지금 탭·필터 그대로 끝까지 (정보 공유 단독 운영 2단계) */
  const buildCsv: CommunityCsvBuild = async () => {
    const ko = language !== "en";
    const all = await fetchAllAdminPages<CommunityCommentRow>(async (offset, limit) => {
      const sp = new URLSearchParams(apiQuery);
      sp.delete("tabCounts");
      sp.set("offset", String(offset));
      sp.set("limit", String(limit));
      const r = await communityJsonFetch<{ comments?: CommunityCommentRow[]; total?: number | null }>(
        `/api/admin/community/engine/comments?${sp.toString()}`
      );
      if (!r.ok) return null;
      return { rows: r.json.comments ?? [], total: typeof r.json.total === "number" ? r.json.total : null };
    }, 200);
    if (!all) return null;
    return {
      filename: `info-share-comments-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        tr("admin_community_csv_col_id"),
        tr("admin_community_csv_col_kind"),
        tr("admin_community_csv_col_content"),
        tr("admin_community_csv_col_post"),
        tr("admin_community_csv_col_topic"),
        tr("admin_community_csv_col_author"),
        tr("admin_community_csv_col_author_id"),
        tr("admin_community_csv_col_status"),
        tr("admin_community_csv_col_reports"),
        tr("admin_community_csv_col_created"),
      ],
      rows: all.rows.map((r) => [
        r.id,
        r.kind === "reply" ? tr("admin_community_target_type_reply") : tr("admin_community_target_type_comment"),
        r.content ?? "",
        r.post_title ?? "",
        r.topic_slug ? topicNameOf(r.topic_slug) : "",
        r.author_label ?? r.author_nickname ?? "",
        r.user_id ?? "",
        adminCommunityLabel("content_status", r.status ?? "", ko).label,
        r.report_count ?? 0,
        r.created_at ? formatAdminManilaDateTime(r.created_at) : "",
      ]),
    };
  };

  const bulkBar =
    n > 0 ? (
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2">
        <span className="text-[13px] font-semibold text-sam-fg" data-community-comments-selected={allResults ? "all-results" : "ids"}>
          {allResults ? tr("admin_info_share_posts_all_results_selected", { n }) : tr("admin_community_comments_selected_n", { n })}
        </span>
        {canSelectAllResults ? (
          <AdminActionButton
            variant="ghost"
            size="sm"
            disabled={overBulkMax}
            title={overBulkMax ? tr("admin_info_share_posts_bulk_max_hint", { max: COMMENT_BULK_MAX }) : undefined}
            onClick={() => setAllResultsScope(queryScopeKey)}
            data-community-comments-select-all-results="1"
          >
            {tr("admin_info_share_posts_select_all_results", { n: total ?? 0 })}
          </AdminActionButton>
        ) : null}
        {/* CTA 표준 §C-0-2 버튼 줄: 왼쪽 선택 해제 → 오른쪽 보조 → 경고 → 위험 (정보 공유 단독 운영 2단계) */}
        <AdminActionButton variant="quiet" onClick={clearSelection}>
          {tr("admin_community_comments_bulk_clear_selection")}
        </AdminActionButton>
        <span className="flex-1" aria-hidden />
        <AdminActionButton
          variant="secondary"
          disabled={!canContent}
          title={noPermTitle}
          onClick={() => setAction({ kind: "restore", ids: bulkIds(), allResults })}
        >
          {tr(tab === "deleted" ? "admin_community_postd_restore_btn" : "admin_community_comments_bulk_restore")}
        </AdminActionButton>
        <AdminActionButton
          variant="warning"
          disabled={!canContent}
          title={noPermTitle}
          onClick={() => setAction({ kind: "hide", ids: bulkIds(), allResults })}
        >
          {tr("admin_community_comments_bulk_hide")}
        </AdminActionButton>
        {isBulkActionAllowed(policy, "soft_delete") ? (
          <AdminActionButton
            variant="danger"
            disabled={!canContent}
            title={noPermTitle}
            onClick={() => setAction({ kind: "delete", ids: bulkIds(), allResults })}
          >
            {tr("admin_community_comments_bulk_delete")}
          </AdminActionButton>
        ) : null}
      </div>
    ) : null;

  const actionRows = action
    ? (() => {
        const targets = action.allResults ? rows : action.ids.map((id) => knownRows.get(id)).filter((r): r is CommunityCommentRow => Boolean(r));
        const count = action.allResults ? (total ?? 0) : action.ids.length;
        const first = targets[0];
        return [
          {
            label: tr("admin_community_comments_row_target"),
            value: action.allResults
              ? tr("admin_info_share_posts_all_results_selected", { n: count })
              : count === 1
                ? tr("admin_community_comments_row_one")
                : tr("admin_community_comments_row_selected", { n: count }),
          },
          {
            label: tr("admin_community_comments_row_content"),
            value: tr(count > 1 ? "admin_community_comments_row_quote_more" : "admin_community_comments_row_quote", {
              text: String(first?.content ?? "").slice(0, 60),
            }),
          },
          ...(count === 1 && first
            ? [{ label: tr("admin_community_comments_row_status"), value: adminCommunityLabel("content_status", first.status, ko).label }]
            : []),
        ];
      })()
    : [];

  return (
    <AdminManagementSurfaceRoot wave="w3" proofSurface="community-comments">
      <CommunityListShell
        title={tr("admin_community_comments_page_title")}
        description={tr("admin_community_comments_desc")}
        actions={
          <>
            <AdminActionButton variant="neutral" onClick={reload} disabled={loading}>
              {tr("admin_community_comments_reload")}
            </AdminActionButton>
            <CommunityCsvExportButton build={buildCsv} />
          </>
        }
        banner={
          <>
            <AdminResultBanner ko={ko} result={banner} onClose={() => setBanner(null)} />
            {topicFilterTruncated ? (
              <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-warning">
                {tr("admin_community_topic_filter_truncated")}
              </div>
            ) : null}
          </>
        }
        tabs={
          <CommunityTabs
            tabs={TABS.map((t) => ({
              value: t.value,
              label: tr(t.labelKey),
              count: t.value === tab && !loading && !loadErr ? total : (tabCounts?.[t.value] ?? null),
            }))}
            value={tab}
            onChange={(v) => set({ tab: v, status: null, reported: null })}
          />
        }
        filterBar={filterBar}
        bulkBar={
          <>
            {rows.length > 0 && !loading ? (
              <label className="flex items-center gap-2 px-1 text-[12px] text-sam-muted">
                <AdminManagementSelectionCheckbox
                  role="header"
                  state={allResults ? "all" : selection.headerState}
                  onToggle={() => {
                    setAllResultsScope(null);
                    selection.toggleAll();
                  }}
                  aria-label={tr("admin_community_select_page_all")}
                />
                {tr("admin_community_select_page_all")}
              </label>
            ) : null}
            {bulkBar}
          </>
        }
        footer={<CommunityListPagination lq={lq} total={total} disabled={loading} />}
      >
        {body}
      </CommunityListShell>

      {commentId && !action ? (
        <AdminCommunityCommentDetailSheet
          key={commentId}
          commentId={commentId}
          canContent={canContent}
          noPermTitle={noPermTitle}
          isSuperAdmin={!meLoading && isSuperAdmin}
          topicNameOf={topicNameOf}
          returnTo={selfHref}
          onClose={() => setSheetCommentId(null)}
          onBanner={setBanner}
          onChanged={reload}
        />
      ) : null}

      {action ? (
        <CommunityActionSheet
          moderationReasons={action.kind !== "restore"}
          title={tr("admin_community_comments_sheet_title", { action: tr(ACTION_LABEL[action.kind]) })}
          rows={actionRows}
          notice={
            action.kind === "hide"
              ? tr("admin_community_comments_notice_hide")
              : action.kind === "delete"
                ? tr("admin_community_comments_notice_delete")
                : tr("admin_community_comments_notice_restore")
          }
          reason={action.kind === "restore" ? null : { minLength: 2, placeholder: tr("admin_community_comments_reason_placeholder") }}
          destructive={action.kind === "delete"}
          confirmLabel={tr(ACTION_LABEL[action.kind])}
          onSubmit={(reason) => runAction(action, reason)}
          onClose={() => setAction(null)}
          onSettled={(k) => {
            setAction(null);
            if (k === "stale") setBanner({ ok: false, code: tr("admin_community_post_stale") });
            reload();
          }}
        />
      ) : null}
    </AdminManagementSurfaceRoot>
  );
}
