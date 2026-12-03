"use client";

/**
 * 신고 처리함 `/admin/community/reports` (설계 §C-2 · 목록 화면 틀 §C-0-1).
 * ① 제목·설명 ② 상태 탭(묶음 수) ③ 필터 바(기간 PHT·유형·상세 필터·검색어·조회·초기화) ⑤ 대상별 묶음 표 ⑥ 페이지네이션(20/50/100, URL size).
 * 같은 대상(target_type+target_id)의 신고는 1행 「신고 n건」 — 행을 누르면 오른쪽 처리 시트(공용 처리 패널).
 * 탭·필터·페이지는 URL 에 있다 → 상세 페이지 다녀와도 그대로.
 * 이 원장은 community_reports 만 — 회원·사장님 문의는 고객지원.
 * 「CSV 내보내기」(정보 공유 단독 운영 2단계 C13) — 지금 탭·필터·기간 그대로 `GET /api/admin/community/reports`(화면과 같은 함수)를 끝까지.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { useAdminMe } from "@/hooks/useAdminMe";
import type {
  CommunityReportGroupList,
  CommunityReportGroupRow,
  CommunityReportInboxTab,
  CommunityReportStaleFilter,
  CommunityReportTargetFilter,
} from "@/lib/community-feed/admin-community-reports";
import { ARO_IA_001_COMMUNITY_SUPPORT_PATH, ARO_IA_001_OWNERS } from "@/lib/admin/aro-ia-001-community-common-links";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { adminCommunityLabel, splitCommunityReportReason } from "@/lib/admin/status-labels/community-status-labels";
import { AdminManagementSurfaceRoot } from "@/components/admin/management";
import {
  COMMUNITY_TD,
  CommunityAuthorCell,
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListEmpty,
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
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { AdminErrorState } from "@/components/admin/ui/AdminStateViews";
import {
  CommunityReportDecisionPanel,
  nextReportActions,
} from "@/components/admin/community/reports/CommunityReportDecisionPanel";
import {
  CommunityBannerView,
  CommunityDrawer,
  communityActionFetch,
  communityAdminErrorText,
  communityPlainExcerpt,
  communityWarningsOf,
} from "@/components/admin/community/reports/community-report-admin-shared";
import { useAdminResultToast } from "@/components/admin/community/community-result-toast";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";

export type AdminCommunityReportsFilters = {
  tab: CommunityReportInboxTab;
  type: CommunityReportTargetFilter;
  /** `stale=24h` — 가장 오래된 처리 대기 신고가 24시간 넘은 대상만 (대시보드 링크 · 감사 3단계 DB4) */
  stale: CommunityReportStaleFilter;
  q: string;
  targetId: string;
  topicSlug: string;
  reporterId: string;
  authorId: string;
  periodError: string | null;
};

const TAB_LABEL: Record<CommunityReportInboxTab, MessageKey> = {
  pending: "admin_community_reports_tab_pending",
  reviewing: "admin_community_reports_tab_reviewing",
  resolved: "admin_community_reports_tab_resolved",
  dismissed: "admin_community_reports_tab_dismissed",
  all: "admin_community_reports_tab_all",
};

/** 조회 조건 추가 키 (URL) — 탭(`status`)은 [초기화] 후에도 유지 */
const REPORT_EXTRAS = ["type", "targetId", "topicSlug", "reporterId", "authorId", "stale"] as const;

const EMPTY_TEXT: Record<CommunityReportInboxTab, MessageKey> = {
  pending: "admin_community_reports_empty_pending",
  reviewing: "admin_community_reports_empty_reviewing",
  resolved: "admin_community_reports_empty_resolved",
  dismissed: "admin_community_reports_empty_dismissed",
  all: "admin_community_reports_empty_all",
};

export function AdminCommunityReportsPage({
  result,
  filters,
  highlightId = "",
  scopeTabs = null,
}: {
  result: CommunityReportGroupList;
  filters: AdminCommunityReportsFilters;
  /** 서버가 쓴 페이지 크기 (URL size 와 같다 — 표시는 lq 기준) */
  pageSize?: number;
  highlightId?: string;
  /** 신고함 범위 탭(정보 공유 ↔ 모임) — 서버 page 가 건수와 함께 넘긴다 */
  scopeTabs?: ReactNode;
}) {
  const router = useRouter();
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  const qs = useCommunityQueryState();
  const lq = useCommunityListQuery({ extras: REPORT_EXTRAS, keepOnReset: { status: true } });
  const { permissions, isSuperAdmin, loading: meLoading } = useAdminMe();
  const canModerate = !meLoading && communityAreaAllowed(permissions, "moderation", isSuperAdmin);
  const [openId, setOpenIdState] = useState<string>(highlightId.trim());
  /** 처리 시트 = 주소 `rid` (새로고침·공유해도 같은 신고가 열림). 서버 재조회 없이 주소만 바꾼다. */
  const setOpenId = (id: string) => {
    setOpenIdState(id);
    if (typeof window === "undefined") return;
    const next = new URLSearchParams(window.location.search);
    next.delete("reportId");
    if (id) next.set("rid", id);
    else next.delete("rid");
    const q = next.toString();
    // 첫 인자 null — Next 가 내부 상태를 복사하고 useSearchParams·라우터 주소를 함께 맞춘다(서버 재조회 없음).
    // 현재 state(`__NA`)를 넘기면 라우터 동기화를 건너뛰어 다음 refresh 때 옛 주소로 되돌아간다.
    window.history.replaceState(null, "", q ? `${window.location.pathname}?${q}` : window.location.pathname);
  };
  const [busyKey, setBusyKey] = useState<string | null>(null);
  /** 어드민 감사 7단계 S5 — 결과 안내는 공용 토스트 (화면 자체 결과 배너 없음) */
  const notifyResult = useAdminResultToast(ko);
  const toast = useAdminToast();

  const hasDetailFilter = Boolean(
    filters.targetId || filters.authorId || filters.reporterId || filters.topicSlug || filters.stale
  );

  const targetLabel = (g: CommunityReportGroupRow) => {
    if (g.target.target_type === "user") return tr("admin_community_reports_member");
    const displayTarget = g.target.display_target ?? (g.target.target_type === "comment" ? "comment" : "post");
    return displayTarget === "reply"
      ? tr("admin_community_target_type_reply")
      : displayTarget === "comment"
        ? tr("admin_community_target_type_comment")
        : tr("admin_community_target_type_post");
  };

  /** 「검토 시작」 L0 — 대표 신고 open → reviewing */
  const startReview = async (g: CommunityReportGroupRow) => {
    setBusyKey(g.key);
    const { result: r, json } = await communityActionFetch(
      `/api/admin/community-reports/${encodeURIComponent(g.primary_report_id)}`,
      "PATCH",
      { status: "reviewing", expectedStatus: g.primary_status }
    );
    setBusyKey(null);
    router.refresh();
    if (r.ok) {
      const warn = communityWarningsOf(json, language);
      notifyResult({ tone: warn.length ? "warning" : "success", text: tr("admin_community_reports_review_started"), extra: warn });
    } else if (r.status === 409) {
      toast.info(tr("admin_community_post_stale"));
    } else {
      toast.error(communityAdminErrorText(r.code, ko));
    }
  };

  const groups = result.groups;

  /** CSV 내보내기 — 지금 탭·유형·상세 필터·검색어·기간 그대로 끝까지 (대상별 묶음 1행) */
  const buildCsv: CommunityCsvBuild = async () => {
    const all = await fetchAllAdminPages<CommunityReportGroupRow>(async (offset, limit) => {
      const sp = lq.apiParams();
      sp.set("status", filters.tab);
      sp.set("offset", String(offset));
      sp.set("limit", String(limit));
      const res = await fetch(`/api/admin/community/reports?${sp.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; total?: number; groups?: CommunityReportGroupRow[] } | null;
      if (!res.ok || !j?.ok) return null;
      return { rows: j.groups ?? [], total: typeof j.total === "number" ? j.total : null };
    }, 100);
    if (!all) return null;
    return {
      filename: `info-share-reports-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        tr("admin_community_csv_col_kind"),
        tr("admin_community_csv_col_target"),
        tr("admin_community_csv_col_id"),
        tr("admin_community_csv_col_author"),
        tr("admin_community_csv_col_author_id"),
        tr("admin_community_csv_col_reports"),
        tr("admin_info_share_csv_col_reporters"),
        tr("admin_community_csv_col_reason"),
        tr("admin_info_share_csv_col_latest_report"),
        tr("admin_community_csv_col_status"),
      ],
      rows: all.rows.map((g) => {
        const tg = g.target;
        const displayTarget = tg.display_target ?? (tg.target_type === "comment" ? "comment" : "post");
        const title =
          tg.target_type === "user"
            ? tg.author_label ?? ""
            : displayTarget === "post"
              ? tg.post_title?.trim() ?? ""
              : communityPlainExcerpt(tg.target_content_preview, 200);
        const { code, text } = splitCommunityReportReason(g.latest_reason);
        const reason = adminCommunityLabel("report_reason", code, ko);
        return [
          targetLabel(g),
          title,
          tg.target_id,
          tg.author_label ?? "",
          tg.post_author_id ?? "",
          g.report_count,
          g.reporter_count,
          [reason.known ? reason.label : tr("admin_community_reports_reason_other"), text].filter(Boolean).join(" · "),
          g.latest_at ? formatAdminManilaDateTime(g.latest_at) : "",
          adminCommunityLabel("report_status", g.group_status, ko).label,
        ];
      }),
    };
  };

  return (
    <AdminManagementSurfaceRoot wave="w3" proofSurface="community-reports">
      <span className="sr-only" data-admin-community-reports-owner={ARO_IA_001_OWNERS.report} />
      <CommunityListShell
        title={tr("admin_community_reports_inbox_title")}
        description={tr("admin_community_reports_desc")}
        actions={
          <>
            <AdminActionLink href={ARO_IA_001_COMMUNITY_SUPPORT_PATH} variant="quiet" data-admin-cross-link="community-report-to-support">
              {tr("admin_community_reports_link_support")}
            </AdminActionLink>
            <AdminActionButton variant="secondary" disabled={busyKey !== null} onClick={() => router.refresh()}>
              {tr("admin_community_reports_reload")}
            </AdminActionButton>
            <CommunityCsvExportButton build={buildCsv} disabled={!result.ok} />
          </>
        }
        banner={
          <>
            {scopeTabs}
            {filters.periodError ? (
              <CommunityBannerView
                banner={{ tone: "error", text: communityAdminErrorText(filters.periodError, ko) }}
              />
            ) : null}
          </>
        }
        tabs={
          <CommunityTabs
            value={filters.tab}
            onChange={(v) => qs.set({ status: v, pending: null })}
            tabs={(Object.keys(TAB_LABEL) as CommunityReportInboxTab[]).map((k) => ({
              value: k,
              label: tr(TAB_LABEL[k]),
              count: result.ok ? result.counts[k] : null,
            }))}
          />
        }
        filterBar={
          <CommunityFilterBar lq={lq} searchPlaceholder={tr("admin_community_reports_search_placeholder")}>
            <CommunityFilterField label={tr("admin_community_reports_filter_target")}>
              <CommunitySelect
                value={filters.type}
                onChange={(v) => lq.setExtra("type", v)}
                options={[
                  { value: "", label: tr("admin_community_reports_tab_all") },
                  { value: "post", label: tr("admin_community_target_type_post") },
                  { value: "comment", label: tr("admin_community_target_type_comment") },
                  { value: "user", label: tr("admin_community_reports_member") },
                ]}
              />
            </CommunityFilterField>
            {hasDetailFilter ? (
              <div className="flex h-10 flex-wrap items-center gap-1.5 text-[12px]">
                {filters.targetId ? (
                  <FilterChip label={tr("admin_community_reports_chip_target")} onClear={() => lq.setExtra("targetId", "")} />
                ) : null}
                {filters.authorId ? (
                  <FilterChip label={tr("admin_community_reports_chip_author")} onClear={() => lq.setExtra("authorId", "")} />
                ) : null}
                {filters.reporterId ? (
                  <FilterChip label={tr("admin_community_reports_chip_reporter")} onClear={() => lq.setExtra("reporterId", "")} />
                ) : null}
                {filters.topicSlug ? (
                  <FilterChip label={tr("admin_community_reports_chip_topic")} onClear={() => lq.setExtra("topicSlug", "")} />
                ) : null}
                {filters.stale ? (
                  <FilterChip label={tr("admin_community_reports_chip_stale_24h")} onClear={() => lq.setExtra("stale", "")} />
                ) : null}
              </div>
            ) : null}
          </CommunityFilterBar>
        }
        footer={
          result.ok && result.total > 0 ? (
            <>
              <CommunityListPagination lq={lq} total={result.total} />
              {result.truncated ? (
                <p className="px-1 text-[12px] text-sam-muted">{tr("admin_community_reports_truncated")}</p>
              ) : null}
            </>
          ) : null
        }
      >
        {!result.ok ? (
          <AdminErrorState ko={ko} code="load_failed" onRetry={() => router.refresh()} />
        ) : groups.length === 0 ? (
          <CommunityListEmpty lq={lq} message={tr(EMPTY_TEXT[filters.tab])} />
        ) : (
          <CommunityTable head={[
              tr("admin_community_reports_col_target"),
              tr("admin_community_reports_col_author"),
              tr("admin_community_reports_col_reports"),
              tr("admin_community_reports_col_latest_reason"),
              tr("admin_community_reports_col_latest_report"),
              tr("admin_community_reports_col_status"),
              tr("admin_community_reports_col_action"),
            ]}>
            {groups.map((g) => {
              const t = g.target;
              const displayTarget = t.display_target ?? (t.target_type === "comment" ? "comment" : "post");
              const title =
                t.target_type === "user"
                  ? t.author_label ?? tr("admin_community_reports_member")
                  : displayTarget === "post"
                    ? t.post_title?.trim() || tr("admin_posts_no_title")
                    : communityPlainExcerpt(t.target_content_preview, 60) || tr("admin_community_reports_no_content");
              const { code, text } = splitCommunityReportReason(g.latest_reason);
              const reason = adminCommunityLabel("report_reason", code, ko);
              const canReview = canModerate && nextReportActions(g.primary_status, isSuperAdmin).includes("review");
              const open = () => setOpenId(g.primary_report_id);
              return (
                <tr
                  key={g.key}
                  onClick={open}
                  className={`cursor-pointer border-b border-sam-border-soft hover:bg-sam-app ${
                    openId === g.primary_report_id ? "bg-sam-warning-soft" : ""
                  }`}
                >
                  <td className={COMMUNITY_TD}>
                    <span className="flex max-w-[22rem] flex-col gap-0.5">
                      <span className="sam-text-xxs font-semibold text-sam-muted">{targetLabel(g)}</span>
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate font-medium text-sam-fg">{title}</span>
                        {t.moderation_href ? (
                          <Link
                            href={communityDetailHref(t.moderation_href, qs.selfHref)}
                            onClick={(e) => e.stopPropagation()}
                            className="shrink-0 sam-text-xxs text-sam-info hover:underline"
                          >
                            {t.target_type === "user" ? tr("admin_community_reports_view_member") : tr("admin_community_reports_manage_original")}
                          </Link>
                        ) : null}
                      </span>
                      {displayTarget !== "post" && t.post_title ? (
                        <span className="truncate sam-text-xxs text-sam-muted">
                          {tr("admin_community_reports_post_title", { title: t.post_title })}
                        </span>
                      ) : null}
                      {t.target_found === false ? (
                        <span className="sam-text-xxs text-sam-danger">{tr("admin_community_reports_target_purged")}</span>
                      ) : t.target_status && t.target_status !== "active" ? (
                        <span>
                          <CommunityStatusBadge domain="content_status" value={t.target_status} ko={ko} />
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className={COMMUNITY_TD} onClick={(e) => e.stopPropagation()}>
                    <CommunityAuthorCell
                      userId={t.post_author_id}
                      nickname={t.author_identity?.nickname}
                      handle={t.author_identity?.username}
                    />
                  </td>
                  <td className={`${COMMUNITY_TD} whitespace-nowrap`}>
                    <span className="font-semibold text-sam-fg">{tr("admin_count_items", { n: g.report_count })}</span>
                    <span className="block sam-text-xxs text-sam-muted">
                      {tr("admin_feed_reports_col_reporter")} {tr("admin_community_reports_people_n", { n: g.reporter_count })}
                    </span>
                  </td>
                  <td className={COMMUNITY_TD}>
                    <span className="font-medium text-sam-fg">{reason.known ? reason.label : tr("admin_community_reports_reason_other")}</span>
                    {text ? <p className="line-clamp-2 max-w-[16rem] sam-text-xxs text-sam-muted">{text}</p> : null}
                  </td>
                  <td className={COMMUNITY_TD}>
                    <CommunityTimeCell iso={g.latest_at} />
                  </td>
                  <td className={COMMUNITY_TD}>
                    <CommunityStatusBadge domain="report_status" value={g.group_status} ko={ko} />
                  </td>
                  <td className={COMMUNITY_TD} onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap gap-1" data-admin-report-cta-state={g.primary_status}>
                      {canReview ? (
                        <AdminActionButton
                          variant="ghost"
                          size="sm"
                          disabled={busyKey === g.key}
                          onClick={() => void startReview(g)}
                        >
                          {busyKey === g.key ? tr("admin_community_settings_processing") : tr("admin_community_reports_start_review")}
                        </AdminActionButton>
                      ) : null}
                      <AdminActionButton variant="ghost" size="sm" onClick={open}>
                        {g.primary_status === "open" || g.primary_status === "reviewing" ? tr("admin_community_reports_handle") : tr("admin_community_reports_view")}
                      </AdminActionButton>
                    </div>
                  </td>
                </tr>
              );
            })}
          </CommunityTable>
        )}
      </CommunityListShell>

      {openId ? (
        <CommunityDrawer
          title={tr("admin_community_reports_handle_title")}
          onClose={() => setOpenId("")}
        >
          <CommunityReportDecisionPanel key={openId} reportId={openId} onMutated={() => router.refresh()} onClose={() => setOpenId("")} />
        </CommunityDrawer>
      ) : null}
    </AdminManagementSurfaceRoot>
  );
}

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-sam-border bg-sam-app px-2 py-1 text-sam-fg">
      {label}
      <AdminActionButton variant="quiet" size="sm" onClick={onClear} aria-label={t("admin_community_reports_chip_clear_aria", { label })} className="h-auto! px-1!">
        ×
      </AdminActionButton>
    </span>
  );
}
