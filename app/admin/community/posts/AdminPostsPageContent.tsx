"use client";

/**
 * 정보 공유 게시글 목록 (설계 §C-5 · §C-0-1 목록 화면 틀 · 정보 공유 3단계 §4-3 C5·C6·C7 · §5-4 「게시글 목록」 · 시안 §4-4).
 * 탭(게시 중·숨김·삭제·공지·고정·가져온 글·신고된 글·전체 — 모두 건수) · 검색(제목·본문) · 작성자 칩 · 주제 · 작성 구분 · 기간(PHT) · 페이지 — 모두 URL.
 * 행에서는 「상세」만, 상태 변경은 선택 후 일괄 처리 줄(다시 공개/복구 L1 · 주제 변경 L1 · 숨기기 L2 · 삭제 L2 · 영구 삭제 L3)로만 —
 * 서버 1회 처리(bulk-status · bulk-topic · bulk-delete), 쪽을 넘겨도 선택 유지, 「검색 결과 n건 전체 선택」은 서버가 같은 조건으로 다시 계산.
 * 상태 select 즉시 반영 없음 (C-18).
 */
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { COMMUNITY_POST_BULK_MAX, absolutizeCommunityPostFilterQuery } from "@/lib/admin/community-admin/community-post-list-filter";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { useAdminMe } from "@/hooks/useAdminMe";
import {
  AdminManagementSelectionCheckbox,
  AdminManagementSurfaceRoot,
  useAdminManagementSelection,
} from "@/components/admin/management";
import { COMMUNITY_POST_ENTITY_ACTION_POLICY, isBulkActionAllowed } from "@/lib/admin/management";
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
  CommunityStatusBadge,
  CommunityTable,
  CommunityTabs,
  CommunityTimeCell,
  communityDetailHref,
  useCommunityListQuery,
  useCommunityQueryState,
  type CommunityListLoadState,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminCommunityLabel } from "@/lib/admin/status-labels/community-status-labels";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { communityAdminListPeriodParams } from "@/lib/admin/community-admin/community-admin-period";
import {
  COMMUNITY_HARD_DELETE_BLOCK_KEY,
  COMMUNITY_POSTS_LIST_PATH,
  communityJsonFetch,
  communityPostErrorText,
  useCommunityTopicOptions,
  useTopicNameOf,
} from "@/components/admin/community/posts/community-post-admin-shared";
import { useAdminResultToast } from "@/components/admin/community/community-result-toast";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { CommunityPostCountAddSheet } from "@/components/admin/community/posts/CommunityPostCountAddSheet";
import { COMMUNITY_POST_COUNT_ADD_MAX_ITEMS } from "@/lib/admin/community-admin/community-post-count-add";

type CommunityPostRow = {
  id: string;
  user_id?: string | null;
  topic_slug?: string | null;
  topicSlug?: string | null;
  category?: string | null;
  title?: string | null;
  status?: string | null;
  is_reported?: boolean | null;
  report_count?: number | null;
  like_count?: number | null;
  comment_count?: number | null;
  view_count?: number | null;
  /** 어드민이 더한 수 (앱 표시 = 실제 + 더함 · 설계 2026-12-05 §8) */
  view_count_added?: number | null;
  like_count_added?: number | null;
  is_sample_data?: boolean | null;
  created_at?: string | null;
  published_at?: string | null;
  updated_at?: string | null;
  origin_kind?: string | null;
  public_attribution_name?: string | null;
  is_notice?: boolean | null;
  pinned_at?: string | null;
  pinned_until?: string | null;
  /** 서버 enrich — 닉네임 | 아이디 */
  author_label?: string | null;
  author_nickname?: string | null;
  author_username?: string | null;
};

type BulkKind = "hide" | "restore" | "soft_delete" | "hard_delete" | "topic" | "counts";

/** 탭 — 시안 §4-4 순서·이름 그대로. 서버 조건은 `applyCommunityPostListFilter` (목록·건수·일괄 공용) */
const TABS = [
  { value: "active", labelKey: "admin_info_share_posts_tab_active" },
  { value: "hidden", labelKey: "admin_info_share_posts_tab_hidden" },
  { value: "deleted", labelKey: "admin_info_share_posts_tab_deleted" },
  { value: "notices", labelKey: "admin_info_share_posts_tab_notices" },
  { value: "imported", labelKey: "admin_info_share_posts_tab_imported" },
  { value: "reported", labelKey: "admin_info_share_posts_tab_reported" },
  { value: "all", labelKey: "admin_info_share_posts_tab_all" },
] as const satisfies readonly { value: string; labelKey: MessageKey }[];

/** 영구 삭제 한 번의 상한 — bulk-delete 의 MAX_BATCH 와 같다 */
const HARD_DELETE_MAX = 50;

/** 일괄 결과 실패 사유 → 문구 (bulk-status · bulk-topic `failures[].reason`) */
const BULK_FAIL_KEY: Record<string, MessageKey> = {
  not_found: "admin_info_share_posts_fail_not_found",
  no_updates: "admin_info_share_posts_fail_no_updates",
  promotion_fault_required: "admin_info_share_posts_fail_promotion",
  conflict: "admin_info_share_posts_fail_conflict",
  update_failed: "admin_info_share_posts_fail_update",
  topic_pinned: "admin_info_share_posts_fail_topic_pinned",
  question_not_allowed: "admin_info_share_e_err_question_not_allowed",
};

type BulkResultJson = {
  done?: number;
  failed?: number;
  failures?: { id: string; reason: string }[];
  closedReportIds?: string[];
  reportsWarning?: boolean;
  auditFailed?: number;
};

const ORIGIN_OPTIONS = [
  { value: "", labelKey: "common_all" },
  { value: "member", labelKey: "admin_community_posts_origin_member" },
  { value: "imported", labelKey: "admin_community_posts_origin_imported" },
  { value: "admin", labelKey: "admin_community_posts_origin_admin" },
] as const satisfies readonly { value: string; labelKey: MessageKey }[];

/** 조회 조건 추가 키 (URL) — `authorId` 는 예전 링크 호환. 탭(`tab`)과 옛 탭 키(`status`·`reportedOnly`·`reported`)는 탭 쪽이 관리 */
const POST_EXTRAS = ["topicSlug", "origin", "userId", "authorId", "postId"] as const;

/** 탭 — `tab` 우선, 예전 링크(`status`, `reportedOnly=1`)도 그대로 연다 */
function resolveTab(get: (k: string) => string): string {
  const tab = get("tab");
  if (TABS.some((x) => x.value === tab)) return tab;
  if (get("reportedOnly") === "1" || get("reported") === "1") return "reported";
  const st = get("status");
  if (st === "active" || st === "hidden" || st === "deleted") return st;
  return "all";
}

function isPinnedNow(r: CommunityPostRow): boolean {
  if (!r.pinned_at) return false;
  return !r.pinned_until || Date.parse(r.pinned_until) > Date.now();
}

export function AdminPostsPageContent() {
  const { language, t } = useI18n();
  const ko = language !== "en";
  const { get, set } = useCommunityQueryState();
  const lq = useCommunityListQuery({ extras: POST_EXTRAS });
  const { selfHref } = lq;
  const page = lq.query.page;
  const pageSize = lq.query.size;
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canContent = !meLoading && communityAreaAllowed(permissions, "content", isSuperAdmin);
  const policy = COMMUNITY_POST_ENTITY_ACTION_POLICY;
  const { topics } = useCommunityTopicOptions();
  const topicNameOf = useTopicNameOf(topics);

  const tab = resolveTab(get);
  /** 삭제됨 탭에서는 되살리기 = 「복구」, 그 밖(숨김 등)은 「다시 공개」 (CTA 표준 §C-0-2) */
  const restoreLabelKey = tab === "deleted" ? "admin_community_postd_restore_btn" : "admin_community_posts_action_restore";
  const q = lq.query.q;
  const topicSlug = lq.query.extras.topicSlug;
  const origin = lq.query.extras.origin;
  const userId = lq.query.extras.userId || lq.query.extras.authorId;
  const postId = lq.query.extras.postId;
  const period = lq.legacyPeriod;
  const from = lq.query.from;
  const to = lq.query.to;

  const [rows, setRows] = useState<CommunityPostRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(null);
  /** 어드민 감사 7단계 S5 — 결과 안내는 공용 토스트 (화면 자체 결과 배너 없음) */
  const notifyResult = useAdminResultToast(ko);
  const toast = useAdminToast();
  const [sheet, setSheet] = useState<BulkKind | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  /** 탭별 건수 — 목록을 불러올 때마다 같은 필터(상태 제외)로 함께 받는다 (정보 공유 단독 운영 2단계 · 탭 건수 표준) */
  const [tabCounts, setTabCounts] = useState<Record<string, number | null> | null>(null);
  /** 목록을 받은 시각 — 「검색 결과 전체」의 상대 기간(오늘·7일·30일)을 그 순간의 절대 날짜로 바꿀 때 쓴다 */
  const [fetchedAt, setFetchedAt] = useState<number>(() => Date.now());

  /** 선택 범위 = 탭·조건 (쪽·쪽 크기는 빼서 쪽을 넘겨도 선택 유지 — C6) */
  const queryScopeKey = [tab, q, topicSlug, origin, userId, postId, period, from, to].join("|");
  const selectableIds = useMemo(() => rows.map((r) => r.id).filter(Boolean), [rows]);
  const selection = useAdminManagementSelection({ queryScopeKey, selectableIds });
  /** 쪽을 넘겨 고른 글의 제목 등 — 같은 조건에서 본 행을 모아 둔다(조건이 바뀌면 버림) */
  const [known, setKnown] = useState<{ scope: string; rows: Map<string, CommunityPostRow> }>(() => ({ scope: "", rows: new Map() }));
  /** 「검색 결과 n건 전체 선택」 — 켠 조건과 지금 조건이 같을 때만 유효 */
  const [allResultsScope, setAllResultsScope] = useState<string | null>(null);
  const allResults = allResultsScope === queryScopeKey && !!total;
  const [topicPick, setTopicPick] = useState("");

  const apiQuery = useMemo(() => {
    const sp = new URLSearchParams({
      limit: String(pageSize),
      offset: String((page - 1) * pageSize),
    });
    sp.set("tab", tab);
    // 탭 건수는 조회할 때마다 같은 필터로 함께 받는다(쪽 넘김·처리 뒤 다시 불러오기 포함 — 옛 숫자를 남기지 않음)
    sp.set("tabCounts", "1");
    if (q) sp.set("q", q);
    if (topicSlug) sp.set("topicSlug", topicSlug);
    if (origin) sp.set("origin", origin);
    if (userId) sp.set("userId", userId);
    if (postId) sp.set("postId", postId);
    // 기간은 날짜(YYYY-MM-DD, 필리핀)만 넘긴다 — UTC 경계 변환은 서버 (C-28)
    const pp = communityAdminListPeriodParams({ period, from, to });
    if (pp.period !== "all") {
      sp.set("period", pp.period);
      if (pp.from) sp.set("from", pp.from);
      if (pp.to) sp.set("to", pp.to);
    }
    return sp.toString();
  }, [tab, q, topicSlug, origin, userId, postId, period, from, to, page, pageSize]);

  /**
   * 「검색 결과 전체」 일괄 대상 = 목록과 같은 조회 문자열(쪽·건수 요청만 뺌) — 서버가 같은 조건 함수로 다시 계산.
   * 상대 기간은 목록을 받은 순간의 절대 날짜로 바꾸고, 화면이 본 건수(expectedTotal)를 함께 보내 — 다르면 서버가 409 stale_selection.
   */
  const filterQuery = useMemo(() => {
    const sp = new URLSearchParams(apiQuery);
    sp.delete("limit");
    sp.delete("offset");
    sp.delete("tabCounts");
    return absolutizeCommunityPostFilterQuery(sp.toString(), new Date(fetchedAt));
  }, [apiQuery, fetchedAt]);

  useEffect(() => {
    let cancel = false;
    const scopeAtFetch = queryScopeKey;
    setLoading(true);
    void (async () => {
      const r = await communityJsonFetch<{
        posts?: CommunityPostRow[];
        total?: number | null;
        tabCounts?: Record<string, number | null>;
      }>(
        `/api/admin/community/engine/posts?${apiQuery}`
      );
      if (cancel) return;
      if (!r.ok) {
        // 실패해도 직전 목록은 지우지 않는다 (지시서 §8-5)
        setLoadErr({ code: r.code, status: r.status });
        setTabCounts(null);
      } else {
        const list = r.json.posts ?? [];
        setLoadErr(null);
        setRows(list);
        setTotal(typeof r.json.total === "number" ? r.json.total : null);
        setTabCounts(r.json.tabCounts ?? null);
        setFetchedAt(Date.now());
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

  const reload = useCallback(() => setReloadKey((n) => n + 1), []);

  /** CSV 내보내기 — 지금 탭·필터 그대로 끝까지 (정보 공유 단독 운영 2단계) */
  const buildCsv: CommunityCsvBuild = async () => {
    const all = await fetchAllAdminPages<CommunityPostRow>(async (offset, limit) => {
      const sp = new URLSearchParams(apiQuery);
      sp.delete("tabCounts");
      sp.set("offset", String(offset));
      sp.set("limit", String(limit));
      const r = await communityJsonFetch<{ posts?: CommunityPostRow[]; total?: number | null }>(
        `/api/admin/community/engine/posts?${sp.toString()}`
      );
      if (!r.ok) return null;
      return { rows: r.json.posts ?? [], total: typeof r.json.total === "number" ? r.json.total : null };
    }, 100);
    if (!all) return null;
    const originLabel = (o: string | null | undefined) => {
      const opt = ORIGIN_OPTIONS.find((x) => x.value === (o ?? ""));
      return opt && opt.value ? t(opt.labelKey) : "";
    };
    return {
      filename: `info-share-posts-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        t("admin_community_csv_col_id"),
        t("admin_community_csv_col_title"),
        t("admin_community_csv_col_topic"),
        t("admin_community_csv_col_author"),
        t("admin_community_csv_col_author_id"),
        t("admin_community_csv_col_origin"),
        t("admin_community_csv_col_status"),
        t("admin_community_csv_col_reports"),
        t("admin_community_csv_col_views"),
        t("admin_community_csv_col_likes"),
        t("admin_community_csv_col_comments"),
        t("admin_community_csv_col_created"),
      ],
      rows: all.rows.map((r) => [
        r.id,
        r.title ?? "",
        topicNameOf(r.topicSlug ?? r.topic_slug ?? ""),
        r.author_label ?? r.author_nickname ?? "",
        r.user_id ?? "",
        originLabel(r.origin_kind),
        adminCommunityLabel("content_status", r.status ?? "", ko).label,
        r.report_count ?? 0,
        r.view_count ?? 0,
        r.like_count ?? 0,
        r.comment_count ?? 0,
        r.created_at ? formatAdminManilaDateTime(r.created_at) : "",
      ]),
    };
  };

  const knownRows = useMemo(
    () => (known.scope === queryScopeKey ? known.rows : new Map<string, CommunityPostRow>()),
    [known, queryScopeKey]
  );
  /** 선택한 글 (다른 쪽에서 고른 것 포함) — 「검색 결과 전체」면 지금 쪽 행을 예시로 */
  const selectedRows: CommunityPostRow[] = allResults
    ? rows
    : [...selection.selected].map((id) => knownRows.get(id) ?? { id });
  const bulkCount = allResults ? (total ?? 0) : selection.selectedCount;
  const isRowSelected = (id: string) => allResults || selection.isSelected(id);
  const clearSelection = useCallback(() => {
    setAllResultsScope(null);
    selection.clear();
  }, [selection]);
  const bulkTarget = (): { ids: string[] } | { filterQuery: string; expectedTotal: number } =>
    allResults ? { filterQuery, expectedTotal: total ?? 0 } : { ids: [...selection.selected] };
  const titleOf = useCallback(
    (id: string) => String(knownRows.get(id)?.title ?? "").trim().slice(0, 20) || t("admin_community_posts_untitled"),
    [knownRows, t]
  );

  /** 일괄 API 실패 → 시트 결과 (상한 초과는 건수 문장) */
  const bulkFail = useCallback(
    (res: { status: number; code: string; json: Record<string, unknown> }) => {
      if (res.status === 403) return { ok: false as const, status: 403, code: res.code };
      if (res.code === "stale_selection") {
        // 목록이 바뀌었다 — 아무것도 처리되지 않음. 선택을 풀고 새 목록을 받아 다시 확인하게 한다
        setAllResultsScope(null);
        reload();
        return { ok: false as const, status: 409, code: res.code, message: t("admin_info_share_bulk_stale_selection") };
      }
      if (res.code === "too_many") {
        return {
          ok: false as const,
          status: 400,
          code: res.code,
          message: t("admin_info_share_posts_too_many", { total: Number(res.json.total ?? bulkCount), max: Number(res.json.max ?? COMMUNITY_POST_BULK_MAX) }),
        };
      }
      return { ok: false as const, status: res.status === 409 ? 409 : 400, code: res.code, message: communityPostErrorText(res.code, language) };
    },
    [bulkCount, language, reload, t]
  );

  /** 서버 일괄 결과 → 배너 「성공 n · 실패 m」 (+ 열린 신고 n건 함께 처리 · 실패 사유) */
  const showBulkResult = useCallback(
    (label: string, j: BulkResultJson) => {
      const done = Number(j.done ?? 0);
      const failures = j.failures ?? [];
      const closed = j.closedReportIds?.length ?? 0;
      let text = t("admin_info_share_posts_result", { label, done, failed: failures.length });
      if (closed > 0) text += t("admin_info_share_posts_result_reports", { n: closed });
      if (j.reportsWarning) text += t("admin_info_share_posts_result_reports_warning");
      if (j.auditFailed) text += t("admin_info_share_posts_result_audit_warning", { n: j.auditFailed });
      if (failures.length === 0 && !j.reportsWarning && !j.auditFailed) {
        toast.success(text);
        return;
      }
      const detail = failures
        .slice(0, 5)
        .map((f) => `「${titleOf(f.id)}」 ${BULK_FAIL_KEY[f.reason] ? t(BULK_FAIL_KEY[f.reason]!) : t("admin_community_posts_cannot_process")}`)
        .join(" · ");
      notifyResult({
        ok: false,
        code: detail ? `${text} — ${detail}${failures.length > 5 ? t("admin_community_posts_list_more") : ""}` : text,
      });
    },
    [t, titleOf, notifyResult, toast]
  );

  /** 숨기기·다시 공개/복구·삭제 — 서버 1회 (행마다 조건부 상태 변경 · C6), 결과 성공 n · 실패 m */
  const runStatusBulk = useCallback(
    async (action: "hide" | "restore" | "delete", reason: string) => {
      const res = await communityJsonFetch<BulkResultJson>("/api/admin/community/engine/posts/bulk-status", {
        method: "POST",
        body: { action, ...bulkTarget(), ...(reason ? { reason } : {}) },
      });
      if (!res.ok) return bulkFail(res);
      const label = t(action === "hide" ? "admin_community_posts_action_hidden" : action === "delete" ? "admin_community_posts_action_deleted" : restoreLabelKey);
      showBulkResult(label, res.json);
      clearSelection();
      reload();
      return { ok: true } as const;
    },
    // bulkTarget 은 allResults·filterQuery·selection 으로만 결정된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allResults, filterQuery, selection.selected, bulkFail, clearSelection, reload, restoreLabelKey, showBulkResult, t]
  );

  /** 주제 변경 (L1) — 서버 1회 */
  const runTopicBulk = useCallback(
    async () => {
      const topic = topics.find((x) => x.slug === topicPick);
      if (!topic) return { ok: false as const, status: 400, code: "topic_required", message: t("admin_info_share_posts_sheet_topic_choose") };
      const res = await communityJsonFetch<BulkResultJson>("/api/admin/community/engine/posts/bulk-topic", {
        method: "POST",
        body: { topicId: topic.id, topicSlug: topic.slug, ...bulkTarget() },
      });
      if (!res.ok) return bulkFail(res);
      showBulkResult(t("admin_info_share_posts_topic_btn"), res.json);
      clearSelection();
      reload();
      return { ok: true } as const;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allResults, filterQuery, selection.selected, topics, topicPick, bulkFail, clearSelection, reload, showBulkResult, t]
  );

  const runHardDelete = useCallback(
    async (reason: string) => {
      const res = await communityJsonFetch<{
        deleted?: string[];
        blocked?: { id: string; reason: string }[];
      }>("/api/admin/community/engine/posts/bulk-delete", { method: "POST", body: { ...bulkTarget(), reason } });
      if (!res.ok) {
        if (res.code === "stale_selection") return bulkFail(res);
        if (res.code === "too_many") {
          return {
            ok: false as const,
            status: 400,
            code: res.code,
            message: t("admin_info_share_posts_too_many", { total: Number(res.json.total ?? bulkCount), max: Number(res.json.max ?? HARD_DELETE_MAX) }),
          };
        }
        if (res.status === 403) return { ok: false as const, status: 403, code: res.code };
        return { ok: false as const, status: 400, code: res.code, message: communityPostErrorText(res.code, language) };
      }
      const deleted = res.json.deleted ?? [];
      const blocked = res.json.blocked ?? [];
      if (blocked.length === 0) {
        toast.success(t("admin_community_posts_hard_deleted", { n: deleted.length }));
      } else {
        const detail = blocked
          .slice(0, 6)
          .map((b) => {
            const blockKey = COMMUNITY_HARD_DELETE_BLOCK_KEY[b.reason];
            return `「${titleOf(b.id)}」 ${blockKey ? t(blockKey) : t("admin_community_posts_cannot_process")}`;
          })
          .join(" · ");
        notifyResult({
          ok: false,
          code: t("admin_community_posts_hard_partial", { total: deleted.length + blocked.length, deleted: deleted.length, blocked: blocked.length, detail, more: blocked.length > 6 ? t("admin_community_posts_list_more") : "" }),
        });
      }
      clearSelection();
      reload();
      return { ok: true as const };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allResults, filterQuery, selection.selected, bulkCount, bulkFail, clearSelection, language, reload, t, titleOf]
  );

  const authorChipLabel = userId
    ? String(rows.find((r) => r.user_id === userId)?.author_label ?? "").trim() || t("admin_community_posts_selected_author")
    : "";
  const n = bulkCount;
  const hardAllowed = isBulkActionAllowed(policy, "hard_delete");
  const canSelectAllResults = !allResults && selection.selectedCount > 0 && typeof total === "number" && total > selection.selectedCount && !loading;
  const overBulkMax = typeof total === "number" && total > COMMUNITY_POST_BULK_MAX;

  const sheetRows = [
    {
      label: t("admin_community_posts_sheet_target"),
      value: allResults ? t("admin_info_share_posts_all_results_selected", { n }) : t("admin_community_posts_sheet_selected_n", { n }),
    },
    {
      label: t("admin_community_posts_sheet_examples"),
      value:
        selectedRows
          .slice(0, 3)
          .map((r) => `「${String(r.title ?? "").trim().slice(0, 24) || t("admin_community_posts_untitled")}」`)
          .join(", ") + (n > 3 ? t("admin_community_posts_list_more") : ""),
    },
  ];

  const bulkBar =
    n > 0 ? (
      <div
        data-community-posts-bulk-bar="1"
        className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2"
      >
        <span className="text-[13px] font-semibold text-sam-fg" data-community-posts-selected={allResults ? "all-results" : "ids"}>
          {allResults ? t("admin_info_share_posts_all_results_selected", { n }) : t("admin_community_posts_n_selected", { n })}
        </span>
        {canSelectAllResults ? (
          <AdminActionButton
            variant="ghost"
            size="sm"
            disabled={overBulkMax}
            title={overBulkMax ? t("admin_info_share_posts_bulk_max_hint", { max: COMMUNITY_POST_BULK_MAX }) : undefined}
            onClick={() => setAllResultsScope(queryScopeKey)}
            data-community-posts-select-all-results="1"
          >
            {t("admin_info_share_posts_select_all_results", { n: total ?? 0 })}
          </AdminActionButton>
        ) : null}
        {/* CTA 표준 §C-0-2 버튼 줄: 왼쪽 선택 해제 → 오른쪽 보조 → 경고 → 위험 (설계 §5-4 「게시글 목록」) */}
        <AdminActionButton variant="quiet" onClick={clearSelection}>
          {t("admin_community_posts_clear_selection")}
        </AdminActionButton>
        <span className="flex-1" aria-hidden />
        <AdminActionButton
          variant="secondary"
          disabled={!canContent}
          title={canContent ? undefined : t("admin_community_posts_perm_board_manage")}
          onClick={() => setSheet("restore")}
          data-community-bulk="restore"
        >
          {t(restoreLabelKey)}
        </AdminActionButton>
        <AdminActionButton
          variant="secondary"
          disabled={!canContent}
          title={canContent ? undefined : t("admin_community_posts_perm_board_manage")}
          onClick={() => {
            setTopicPick("");
            setSheet("topic");
          }}
          data-community-bulk="topic"
        >
          {t("admin_info_share_posts_topic_btn")}
        </AdminActionButton>
        <AdminActionButton
          variant="secondary"
          disabled={!canContent || allResults || n > COMMUNITY_POST_COUNT_ADD_MAX_ITEMS}
          title={
            !canContent
              ? t("admin_community_posts_perm_board_manage")
              : allResults
                ? t("admin_info_share_counts_all_results_blocked")
                : n > COMMUNITY_POST_COUNT_ADD_MAX_ITEMS
                  ? t("admin_info_share_counts_too_many", { max: COMMUNITY_POST_COUNT_ADD_MAX_ITEMS })
                  : t("admin_info_share_counts_btn_hint", { max: COMMUNITY_POST_COUNT_ADD_MAX_ITEMS })
          }
          onClick={() => setSheet("counts")}
          data-community-bulk="counts"
        >
          {t("admin_info_share_counts_btn")}
        </AdminActionButton>
        <AdminActionButton
          variant="warning"
          disabled={!canContent}
          title={canContent ? undefined : t("admin_community_posts_perm_board_manage")}
          onClick={() => setSheet("hide")}
          data-community-bulk="hide"
        >
          {t("admin_community_posts_hide_btn")}
        </AdminActionButton>
        {/* 삭제 = 상태 변경(「복구」로 되돌릴 수 있음) · 위험 색 · 영구 삭제는 강조 테두리 */}
        <AdminActionButton
          variant="danger"
          disabled={!canContent}
          title={canContent ? undefined : t("admin_community_posts_perm_board_manage")}
          onClick={() => setSheet("soft_delete")}
          data-community-bulk="soft_delete"
          data-admin-mgmt-row-soft-delete="1"
        >
          {t("admin_community_posts_action_deleted")}
        </AdminActionButton>
        {hardAllowed ? (
          <AdminActionButton
            variant="danger"
            className="ring-2 ring-sam-danger/60"
            disabled={!isSuperAdmin}
            title={isSuperAdmin ? t("admin_community_posts_hard_delete_hint") : t("admin_community_posts_super_admin_only")}
            onClick={() => setSheet("hard_delete")}
            data-community-bulk="hard_delete"
            data-admin-mgmt-hard-delete="1"
          >
            {t("admin_community_posts_hard_delete_btn")}
          </AdminActionButton>
        ) : null}
      </div>
    ) : null;

  const filterBar = (
    <CommunityFilterBar lq={lq} searchPlaceholder={t("admin_community_posts_search_placeholder")} pending={loading}>
      <CommunityFilterField label={t("admin_community_posts_filter_category")}>
        <CommunitySelect
          value={topicSlug}
          onChange={(v) => lq.setExtra("topicSlug", v)}
          options={[
            { value: "", label: t("admin_community_comments_all_topics") },
            ...topics.map((topic) => ({ value: topic.slug, label: topic.is_active ? topic.name : t("admin_community_posts_topic_inactive", { name: topic.name }) })),
            ...(topicSlug && !topics.some((t) => t.slug === topicSlug) ? [{ value: topicSlug, label: topicSlug }] : []),
          ]}
        />
      </CommunityFilterField>
      <CommunityFilterField label={t("admin_community_posts_filter_origin")}>
        <CommunitySelect value={origin} onChange={(v) => lq.setExtra("origin", v)} options={ORIGIN_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))} />
      </CommunityFilterField>
      {userId ? (
        <span className="flex h-10 items-center gap-1 rounded-full border border-sam-border bg-sam-app px-2.5 text-[12px] text-sam-fg">
          {t("admin_community_posts_author_chip", { author: authorChipLabel })}
          <AdminActionButton
            variant="quiet"
            size="sm"
            className="ml-1 h-auto! px-1!"
            onClick={() => lq.patch({ extras: { userId: "", authorId: "" } })}
          >
            {t("admin_community_posts_clear_filter")}
          </AdminActionButton>
        </span>
      ) : null}
      {postId ? (
        <span className="flex h-10 items-center gap-1 rounded-full border border-sam-border bg-sam-app px-2.5 text-[12px] text-sam-fg">
          {t("admin_community_posts_single_post_only")}
          <AdminActionButton variant="quiet" size="sm" className="ml-1 h-auto! px-1!" onClick={() => lq.setExtra("postId", "")}>
            {t("admin_community_posts_clear_filter")}
          </AdminActionButton>
        </span>
      ) : null}
    </CommunityFilterBar>
  );

  const listState: CommunityListLoadState = loadErr
    ? { status: "error", data: total === null && rows.length === 0 ? null : rows, code: loadErr.code, httpStatus: loadErr.status }
    : loading
      ? { status: "loading", data: total === null && rows.length === 0 ? null : rows }
      : { status: "ok", data: rows };
  const mgmtState = loadErr ? "ERROR" : loading ? "LOADING" : rows.length === 0 ? "EMPTY" : "READY";

  const body: ReactNode = (
      <div data-admin-mgmt-state={mgmtState}>
      {tab === "notices" ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[12px] text-sam-muted" data-community-posts-notices-hint="1">
          <span className="flex-1">{t("admin_info_share_posts_notices_tab_hint")}</span>
          <AdminActionLink href="/admin/community/notices" variant="secondary" size="sm">
            {t("admin_info_share_posts_notices_manage")}
          </AdminActionLink>
        </div>
      ) : null}
      <CommunityListBody
        state={listState}
        empty={rows.length === 0}
        lq={lq}
        onRetry={reload}
        emptyMessage={t("admin_community_posts_empty")}
        filteredEmptyMessage={t("admin_community_posts_empty_filtered")}
      >
      <CommunityTable head={["", t("admin_community_posts_col_title"), t("admin_community_posts_filter_category"), t("admin_community_posts_col_author"), t("admin_community_posts_col_status"), t("admin_community_posts_col_reports"), t("admin_community_posts_col_reactions"), t("admin_community_posts_col_published_at"), ""]}>
        {rows.map((r) => {
          const id = r.id;
          const title = String(r.title ?? "").trim() || t("admin_community_posts_untitled");
          const slug = String(r.topicSlug ?? r.topic_slug ?? r.category ?? "").trim();
          const reportCount = Number(r.report_count ?? 0);
          const detailHref = communityDetailHref(`${COMMUNITY_POSTS_LIST_PATH}/${encodeURIComponent(id)}`, selfHref);
          return (
            <tr key={id} className="border-b border-sam-border-soft" data-post-id={id}>
              <td className={COMMUNITY_TD}>
                <AdminManagementSelectionCheckbox
                  role="row"
                  checked={isRowSelected(id)}
                  onToggle={() => {
                    setAllResultsScope(null);
                    selection.toggleRow(id);
                  }}
                  aria-label={t("admin_community_posts_select_row_aria", { title: title.slice(0, 24) })}
                />
              </td>
              <td className={`${COMMUNITY_TD} max-w-[22rem]`}>
                <Link href={detailHref} className="line-clamp-2 font-medium text-sam-fg hover:underline" title={title}>
                  {title}
                </Link>
                <span className="mt-0.5 flex flex-wrap gap-1">
                  {r.is_notice ? <AdminToneBadge tone="progress">{t("admin_community_posts_badge_notice")}</AdminToneBadge> : null}
                  {isPinnedNow(r) ? <AdminToneBadge tone="progress">{t("admin_community_posts_badge_pinned")}</AdminToneBadge> : null}
                  {r.is_sample_data ? <AdminToneBadge tone="warning">{t("admin_feed_posts_sample_badge")}</AdminToneBadge> : null}
                </span>
              </td>
              <td className={`${COMMUNITY_TD} whitespace-nowrap text-sam-muted`}>
                {slug ? (
                  <AdminActionButton variant="ghost" size="sm" className="h-auto! px-0!" onClick={() => lq.setExtra("topicSlug", slug)}>
                    {topicNameOf(slug)}
                  </AdminActionButton>
                ) : (
                  "—"
                )}
              </td>
              <td className={COMMUNITY_TD}>
                {/* 작성자 이름 = 회원 상세(돌아오면 필터 유지 — useAdminReturnLink) · 「이 작성자 글만」 = 작성자 칩(C7) */}
                <CommunityAuthorCell
                  userId={r.user_id}
                  nickname={r.author_nickname ?? r.author_label}
                  handle={r.author_username}
                  origin={r.origin_kind}
                  sourceName={r.public_attribution_name}
                />
                {r.user_id && r.origin_kind !== "imported" && r.origin_kind !== "admin" && userId !== r.user_id ? (
                  <AdminActionButton
                    variant="ghost"
                    size="sm"
                    className="h-auto! px-0! sam-text-xxs"
                    onClick={() => lq.patch({ extras: { userId: r.user_id ?? "", authorId: "" } })}
                    data-community-posts-author-only="1"
                  >
                    {t("admin_info_share_posts_author_only")}
                  </AdminActionButton>
                ) : null}
              </td>
              <td className={COMMUNITY_TD}>
                <CommunityStatusBadge domain="content_status" value={r.status ?? "active"} ko={ko} />
              </td>
              <td className={`${COMMUNITY_TD} tabular-nums`}>
                {reportCount > 0 ? (
                  <Link
                    href={`/admin/community/reports?targetId=${encodeURIComponent(id)}`}
                    className="font-semibold text-sam-warning hover:underline"
                  >
                    {formatAdminNumber(reportCount)}
                  </Link>
                ) : (
                  <span className="text-sam-muted">0</span>
                )}
              </td>
              <td className={`${COMMUNITY_TD} whitespace-nowrap text-[12px] text-sam-muted`}>
                {t("admin_community_posts_likes_n", { n: formatAdminNumber((r.like_count ?? 0) + (r.like_count_added ?? 0)) })} ·{" "}
                <Link href={`/admin/community/comments?postId=${encodeURIComponent(id)}`} className="hover:underline">
                  {t("admin_community_posts_comments_n", { n: formatAdminNumber(r.comment_count ?? 0) })}
                </Link>{" "}
                · {t("admin_community_posts_views_n", { n: formatAdminNumber((r.view_count ?? 0) + (r.view_count_added ?? 0)) })}
                {(r.view_count_added ?? 0) > 0 || (r.like_count_added ?? 0) > 0 ? (
                  <span className="block sam-text-xxs" data-community-posts-added="1">
                    {t("admin_info_share_counts_breakdown", {
                      total: formatAdminNumber((r.view_count ?? 0) + (r.view_count_added ?? 0)),
                      actual: formatAdminNumber(r.view_count ?? 0),
                      added: formatAdminNumber(r.view_count_added ?? 0),
                    })}
                  </span>
                ) : null}
              </td>
              <td className={COMMUNITY_TD}>
                <CommunityTimeCell iso={r.published_at ?? r.created_at} />
              </td>
              <td className={COMMUNITY_TD}>
                <AdminActionLink href={detailHref} variant="ghost" size="sm">
                  {t("admin_community_posts_detail_btn")}
                </AdminActionLink>
              </td>
            </tr>
          );
        })}
      </CommunityTable>
      </CommunityListBody>
      </div>
  );

  const selectAll = rows.length > 0 && !loading && !loadErr ? (
    <label className="flex items-center gap-2 px-1 text-[12px] text-sam-muted">
      <AdminManagementSelectionCheckbox
        role="header"
        state={allResults ? "all" : selection.headerState}
        onToggle={() => {
          setAllResultsScope(null);
          selection.toggleAll();
        }}
        aria-label={t("admin_community_select_page_all")}
      />
      {t("admin_community_select_page_all")}
    </label>
  ) : null;

  return (
    <AdminManagementSurfaceRoot wave="w3" proofSurface="community-posts">
      <CommunityListShell
        title={t("admin_community_posts_title")}
        description={t("admin_community_posts_description")}
        actions={
          <>
            {/* 머리 줄 = CSV 내보내기 · 글 쓰기(주요) — 설계 §5-4 「게시글 목록」 */}
            <CommunityCsvExportButton build={buildCsv} />
            <AdminActionLink href="/admin/community/posts/new" variant="primary" data-community-posts-write="1">
              {t("admin_info_share_posts_write_btn")}
            </AdminActionLink>
          </>
        }
        tabs={
          <CommunityTabs
            tabs={TABS.map((x) => ({
              value: x.value,
              label: t(x.labelKey),
              // 서버가 같은 조건(탭 조건만 다름)으로 센 7개 탭 건수 — 지금 탭은 목록 총 건수와 같은 값
              count: tabCounts?.[x.value] ?? (x.value === tab && !loading ? total : null),
            }))}
            value={tab}
            onChange={(v) => {
              // 탭이 상태·공지·출처 조건을 하나만 건다 — 옛 탭 키(status·reported)를 남기지 않는다. 「가져온 글」은 작성 구분 선택과 겹치지 않게 비운다
              set({ tab: v, status: null, reportedOnly: null, reported: null, ...(v === "imported" ? { origin: null } : {}) });
            }}
          />
        }
        filterBar={filterBar}
        bulkBar={
          <>
            {selectAll}
            {bulkBar}
          </>
        }
        footer={<CommunityListPagination lq={lq} total={total} disabled={loading} />}
      >
        {body}
      </CommunityListShell>

      {sheet === "hide" || sheet === "soft_delete" ? (
        <CommunityActionSheet
          moderationReasons
          title={sheet === "hide" ? t("admin_community_posts_sheet_hide_title", { n }) : t("admin_community_posts_sheet_delete_title", { n })}
          rows={sheetRows}
          notice={
            sheet === "hide"
              ? t("admin_community_posts_sheet_hide_notice")
              : t("admin_community_posts_sheet_delete_notice")
          }
          reason={{ minLength: 2, placeholder: t("admin_community_posts_reason_placeholder") }}
          destructive={sheet === "soft_delete"}
          confirmLabel={sheet === "hide" ? t("admin_community_posts_hide_btn") : t("admin_community_posts_action_deleted")}
          onSubmit={(reason) => runStatusBulk(sheet === "hide" ? "hide" : "delete", reason)}
          onClose={() => setSheet(null)}
          onSettled={(kind) => {
            setSheet(null);
            if (kind === "stale") notifyResult({ ok: false, code: t("admin_community_post_stale") });
            reload();
          }}
        />
      ) : null}
      {sheet === "restore" ? (
        <CommunityActionSheet
          title={t("admin_community_posts_sheet_restore_title", { n })}
          rows={sheetRows}
          notice={t("admin_community_posts_sheet_restore_notice")}
          reason={null}
          confirmLabel={t(restoreLabelKey)}
          onSubmit={() => runStatusBulk("restore", "")}
          onClose={() => setSheet(null)}
          onSettled={() => {
            setSheet(null);
            reload();
          }}
        />
      ) : null}
      {sheet === "topic" ? (
        <CommunityActionSheet
          title={t("admin_info_share_posts_sheet_topic_title", { n })}
          rows={sheetRows}
          notice={t("admin_info_share_posts_sheet_topic_notice")}
          reason={null}
          ready={Boolean(topicPick)}
          confirmLabel={t("admin_info_share_posts_topic_btn")}
          onSubmit={() => runTopicBulk()}
          onClose={() => setSheet(null)}
          onSettled={() => {
            setSheet(null);
            reload();
          }}
        >
          <CommunityFilterField label={t("admin_info_share_posts_sheet_topic_label")}>
            <CommunitySelect
              value={topicPick}
              onChange={setTopicPick}
              options={[
                { value: "", label: t("admin_info_share_posts_sheet_topic_choose") },
                ...topics.filter((x) => x.is_active).map((x) => ({ value: x.slug, label: x.name })),
              ]}
            />
          </CommunityFilterField>
        </CommunityActionSheet>
      ) : null}
      {sheet === "counts" ? (
        <CommunityPostCountAddSheet
          rows={selectedRows}
          onClose={() => setSheet(null)}
          onDone={(applied) => {
            toast.success(t("admin_info_share_counts_done", { n: applied }));
            clearSelection();
            reload();
          }}
        />
      ) : null}
      {sheet === "hard_delete" ? (
        <CommunityActionSheet
          moderationReasons
          title={t("admin_community_posts_sheet_hard_title", { n })}
          rows={sheetRows}
          notice={t("admin_community_posts_sheet_hard_notice")}
          reason={{ minLength: 2, placeholder: t("admin_community_posts_hard_reason_placeholder") }}
          // L3 재입력 = 대상명 (설계 v2 §5-4 · E2): 1건이면 글 제목, 여러 건이면 건수(숫자)
          retypeValue={
            selectedRows.length === 1 && n === 1
              ? (selectedRows[0]?.title?.trim() || selectedRows[0]?.id || String(n)).slice(0, 40)
              : String(n)
          }
          destructive
          confirmLabel={t("admin_community_posts_hard_delete_btn")}
          onSubmit={(reason) => runHardDelete(reason)}
          onClose={() => setSheet(null)}
          onSettled={() => {
            setSheet(null);
            reload();
          }}
        />
      ) : null}
    </AdminManagementSurfaceRoot>
  );
}
