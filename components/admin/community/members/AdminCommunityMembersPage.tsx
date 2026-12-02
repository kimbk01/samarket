"use client";

/**
 * 작성자 조회 (설계 §C-10) — 커뮤니티 활동 기준 회원 목록. 행 → 작성자 상세(조치 포함).
 * URL: q · restricted=1 · account=suspended|active · sort · from/to(PHT) · (호환) period · page · size
 * 일괄 (정보 공유 어드민 설계 §5-4 「회원 목록」 · 4단계): 고른 회원에게 경고 보내기(경고 L2) · 활동 제한(위험 L2)
 * — 서버 1회(제한 목록과 같은 `POST /api/admin/community/restrictions` 의 `userIds` · 단건과 같은 처리를 회원마다 · 상한 50)
 *   · 결과 배너 「성공 n · 실패 m」(성공 = 새로 적용 + 이미 같은 제재가 있음).
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import type { MessageKey } from "@/lib/i18n/messages";
import { translateBy } from "@/lib/i18n/translate-by";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  AdminManagementSelectionCheckbox,
  useAdminManagementSelection,
} from "@/components/admin/management";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import {
  COMMUNITY_TD,
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListBody,
  CommunityListPagination,
  CommunityActionSheet,
  CommunityListShell,
  CommunitySelect,
  CommunityStatusBadge,
  CommunityTable,
  CommunityTabs,
  CommunityTimeCell,
  communityDetailHref,
  useCommunityListQuery,
  type CommunitySheetResult,
  type CommunitySheetSettle,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { communityWarningsOf } from "@/components/admin/community/reports/community-report-admin-shared";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  formatCommunityPoints,
  useCommunityAdminAccess,
  useCommunityAdminJson,
  type CommunityBannerState,
} from "@/components/admin/community/members/use-community-admin-data";
import { ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/operator-ux/admin-reason";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  COMMUNITY_RESTRICTION_DAY_OPTIONS,
  COMMUNITY_SANCTION_BULK_MAX,
  type CommunityRestrictionScope,
} from "@/lib/admin/community-admin/community-sanction-input";
import { adminCommunityLabel } from "@/lib/admin/status-labels/community-status-labels";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import { formatAdminManilaDateTime as csvTime } from "@/lib/admin/metrics/manila-period";

type MemberRow = {
  user_id: string;
  nickname: string | null;
  username: string | null;
  dibay_id: string | null;
  joined_at: string | null;
  post_count: number | null;
  comment_count: number | null;
  last_activity_at: string | null;
  account_status: string | null;
  member_status: string | null;
  points: number | null;
  active_restrictions: { id: string; restriction: string | null; start_at: string | null; end_at: string | null; reason: string | null }[] | null;
  warning_count: number | null;
  reports_received: number | null;
  reports_made: number | null;
};

type MembersResponse = {
  ok?: boolean;
  error?: string;
  total?: number;
  rows?: MemberRow[];
  /** 탭별 건수 (tabCounts=1 · 정보 공유 단독 운영 2단계 E10) — 실패한 탭은 null */
  tabCounts?: { all?: number | null; restricted?: number | null; suspended?: number | null };
};

const SORT_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: "recent", labelKey: "admin_community_members_sort_recent" },
  { value: "posts", labelKey: "admin_community_members_sort_posts" },
  { value: "comments", labelKey: "admin_community_members_sort_comments" },
  { value: "joined", labelKey: "admin_community_members_sort_joined" },
  { value: "nickname", labelKey: "admin_community_members_sort_nickname" },
];
const SORTS = SORT_OPTIONS.map((o) => o.value);

/** 일괄 제재 응답 (`POST /api/admin/community/restrictions` + userIds) */
type BulkSanctionResponse = {
  ok?: boolean;
  error?: string;
  bulk?: boolean;
  applied?: number;
  duplicates?: number;
  failed?: number;
  results?: { userId: string; ok: boolean; error?: string; duplicate?: boolean }[];
  auditWarning?: boolean;
  sideEffectWarning?: boolean;
};

/** 일괄 제재 요청 — 서버 1회(제한 목록 일괄과 같은 API). 화면·시험 공용 */
export async function postCommunityBulkSanction(body: {
  userIds: string[];
  kind: "warning" | "community_restriction";
  restriction?: CommunityRestrictionScope;
  days?: number | null;
  reason: string;
}): Promise<{ result: CommunitySheetResult; data: BulkSanctionResponse | null }> {
  if (body.userIds.length > COMMUNITY_SANCTION_BULK_MAX) {
    return { result: { ok: false, status: 400, code: "too_many_items" }, data: null };
  }
  try {
    const res = await fetch("/api/admin/community/restrictions", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as BulkSanctionResponse;
    if (res.ok && json.ok !== false && json.bulk === true) return { result: { ok: true }, data: json };
    return { result: { ok: false, status: res.status, code: json.error || `http_${res.status}` }, data: null };
  } catch {
    return { result: { ok: false, status: 0, code: "network_error" }, data: null };
  }
}

/** 응답 → 「성공 n · 실패 m」 (성공 = 새로 적용 + 이미 같은 제재가 있음) */
export function communityBulkSanctionCounts(d: BulkSanctionResponse | null): { ok: number; fail: number } {
  return { ok: Number(d?.applied ?? 0) + Number(d?.duplicates ?? 0), fail: Number(d?.failed ?? 0) };
}

/** 일괄 경고·활동 제한 = 제재 등급(L2 · 사유 필수, 재입력 없음) — 설계 §5-4 「회원 목록」 경고 L2 · 위험 L2 */
const BULK_SANCTION_LEVEL = adminActionLevel("sanction");

const BULK_DAY_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  ...COMMUNITY_RESTRICTION_DAY_OPTIONS.map((d) => ({ value: String(d), labelKey: `admin_community_mdetail_days_${d}` as MessageKey })),
  { value: "forever", labelKey: "admin_community_mdetail_days_forever" },
];
const MEMBER_EXTRAS = ["restricted", "account"] as const;

function tabOf(restricted: string, account: string): string {
  if (restricted === "1") return "restricted";
  if (account === "suspended") return "suspended";
  return "all";
}

function num(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? formatAdminNumber(n) : "—";
}

/** `lang` 생략 시 한국어(기존 호출부 동작 유지). */
export function restrictionUntilLabel(endAt: string | null | undefined, lang: string = "ko"): string {
  if (!endAt) return translateBy(lang, "admin_community_members_restricted_forever");
  return translateBy(lang, "admin_community_members_restricted_until", { date: formatAdminManilaDateTime(endAt).slice(5, 10) });
}

export function AdminCommunityMembersPage() {
  const { t, language } = useI18n();
  const sortOptions = SORT_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }));
  const q = useCommunityListQuery({ extras: MEMBER_EXTRAS, sorts: SORTS, defaults: { sort: "recent" } });
  const restricted = q.query.extras.restricted;
  const account = q.query.extras.account;
  const tab = tabOf(restricted, account);
  const hasPeriod = Boolean(q.query.from || q.query.to || q.legacyPeriod);

  // 탭 건수는 조회할 때마다 같은 조건(탭 제외: 검색어·기간)으로 함께 받는다
  const listParams = q.apiParams();
  listParams.set("tabCounts", "1");
  const { state, reload } = useCommunityAdminJson<MembersResponse>(`/api/admin/community/members?${listParams.toString()}`);

  const rowsData = state.data?.rows;
  const rows = useMemo(() => rowsData ?? [], [rowsData]);
  const total = state.status === "ok" ? Number(state.data.total ?? 0) : null;
  const tabCounts = state.status === "error" ? null : (state.data?.tabCounts ?? null);

  // 일괄 선택 — 범위 = 탭·검색·기간·정렬 (쪽을 넘겨도 유지, 조건이 바뀌면 비움)
  const access = useCommunityAdminAccess();
  const canModerate = access.allowed("moderation");
  const queryScopeKey = [tab, q.query.q, q.query.from, q.query.to, q.legacyPeriod, q.query.sort].join("|");
  const selectableIds = useMemo(() => rows.map((r) => r.user_id).filter(Boolean), [rows]);
  const selection = useAdminManagementSelection({ queryScopeKey, selectableIds });
  const [bulk, setBulk] = useState<{ kind: "warning" | "community_restriction"; ids: string[] } | null>(null);
  const [bulkScope, setBulkScope] = useState<CommunityRestrictionScope>("all");
  const [bulkDays, setBulkDays] = useState("7");
  const [banner, setBanner] = useState<CommunityBannerState>(null);
  const [bannerExtra, setBannerExtra] = useState<string[]>([]);
  const bulkResult = useRef<BulkSanctionResponse | null>(null);
  const nameOf = useMemo(() => new Map(rows.map((r) => [r.user_id, r.nickname?.trim() || r.username || formatAdminShortId(r.user_id)])), [rows]);

  const overBulkMax = selection.selectedCount > COMMUNITY_SANCTION_BULK_MAX;

  const settleBulk = (k: CommunitySheetSettle) => {
    const kind = bulk?.kind ?? "warning";
    setBulk(null);
    reload();
    if (k !== "done") {
      setBannerExtra([]);
      setBanner({ ok: true, tone: "warning", message: t(k === "stale" ? "admin_community_post_stale" : "admin_community_list_gone") });
      return;
    }
    const d = bulkResult.current;
    const { ok: okN, fail: failN } = communityBulkSanctionCounts(d);
    const label = t(kind === "warning" ? "admin_community_mdetail_send_warning" : "admin_community_mdetail_restrict_action");
    const warnings = communityWarningsOf((d ?? {}) as Record<string, unknown>, language);
    setBannerExtra([
      ...(d?.results ?? [])
        .filter((r) => !r.ok)
        .slice(0, 5)
        .map((r) => t("admin_info_share_scope_i_bulk_fail_line", { name: nameOf.get(r.userId) ?? formatAdminShortId(r.userId), code: r.error ?? "—" })),
      ...warnings,
    ]);
    setBanner({
      ok: true,
      ...(failN > 0 || warnings.length > 0 ? { tone: "warning" as const } : {}),
      message: t("admin_info_share_scope_i_bulk_result", { label, ok: okN, fail: failN }),
    });
    if (failN === 0) selection.clear();
  };

  const bulkBar =
    selection.selectedCount > 0 ? (
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2" data-community-members-bulk="1">
        <span className="text-[13px] font-semibold text-sam-fg">{t("admin_info_share_scope_i_bulk_selected", { n: selection.selectedCount })}</span>
        <AdminActionButton variant="quiet" onClick={selection.clear}>
          {t("admin_community_comments_bulk_clear_selection")}
        </AdminActionButton>
        {overBulkMax ? (
          <span className="text-[12px] text-sam-warning">{t("admin_info_share_restrict_multi_max", { max: COMMUNITY_SANCTION_BULK_MAX })}</span>
        ) : null}
        <span className="flex-1" aria-hidden />
        <AdminActionButton
          variant="warning"
          disabled={!canModerate || overBulkMax}
          title={access.deniedTitle("moderation")}
          onClick={() => setBulk({ kind: "warning", ids: [...selection.selected] })}
        >
          {t("admin_community_mdetail_send_warning")}
        </AdminActionButton>
        <AdminActionButton
          variant="danger"
          disabled={!canModerate || overBulkMax}
          title={access.deniedTitle("moderation")}
          onClick={() => setBulk({ kind: "community_restriction", ids: [...selection.selected] })}
        >
          {t("admin_community_mdetail_restrict_action")}
        </AdminActionButton>
      </div>
    ) : null;

  /** CSV 내보내기 — 지금 탭·필터·정렬 그대로 끝까지 (정보 공유 단독 운영 2단계) */
  const buildCsv: CommunityCsvBuild = async () => {
    const all = await fetchAllAdminPages<MemberRow>(async (offset, limit) => {
      const sp = q.apiParams();
      sp.set("offset", String(offset));
      sp.set("limit", String(limit));
      const res = await fetch(`/api/admin/community/members?${sp.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => null)) as MembersResponse | null;
      if (!res.ok || !j?.ok) return null;
      return { rows: j.rows ?? [], total: typeof j.total === "number" ? j.total : null };
    }, 100);
    if (!all) return null;
    return {
      filename: `info-share-members-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        t("admin_community_csv_col_nickname"),
        t("admin_community_csv_col_dibay_id"),
        t("admin_community_csv_col_member_id"),
        t("admin_community_csv_col_posts"),
        t("admin_community_csv_col_comments"),
        t("admin_community_csv_col_last_activity"),
        t("admin_community_csv_col_account"),
        t("admin_community_csv_col_warnings"),
        t("admin_community_csv_col_reports_received"),
        t("admin_community_csv_col_reports_made"),
        t("admin_community_csv_col_points"),
        t("admin_community_csv_col_joined"),
      ],
      rows: all.rows.map((r) => [
        r.nickname ?? r.username ?? "",
        r.dibay_id ?? "",
        r.user_id,
        r.post_count ?? 0,
        r.comment_count ?? 0,
        r.last_activity_at ? csvTime(r.last_activity_at) : "",
        r.account_status ? adminCommunityLabel("account_status", r.account_status, language !== "en").label : "",
        r.warning_count ?? 0,
        r.reports_received ?? 0,
        r.reports_made ?? 0,
        r.points ?? "",
        r.joined_at ? csvTime(r.joined_at) : "",
      ]),
    };
  };

  return (
    <CommunityListShell
      title={t("admin_community_members_title")}
      description={t("admin_community_members_desc")}
      actions={<CommunityCsvExportButton build={buildCsv} />}
      tabs={
        <CommunityTabs
          value={tab}
          onChange={(v) =>
            q.patch({
              extras: {
                restricted: v === "restricted" ? "1" : "",
                account: v === "suspended" ? "suspended" : "",
              },
            })
          }
          tabs={[
            { value: "all", label: t("admin_community_members_tab_all"), count: tabCounts?.all ?? null },
            { value: "restricted", label: t("admin_community_members_tab_restricted"), count: tabCounts?.restricted ?? null },
            { value: "suspended", label: t("admin_community_members_tab_suspended"), count: tabCounts?.suspended ?? null },
          ]}
        />
      }
      filterBar={
        <CommunityFilterBar lq={q} searchPlaceholder={t("admin_community_members_search_placeholder")} pending={state.status === "loading"}>
          <CommunityFilterField label={t("admin_community_members_sort_label")}>
            <CommunitySelect value={q.query.sort || "recent"} onChange={q.setSort} options={sortOptions} />
          </CommunityFilterField>
        </CommunityFilterBar>
      }
      banner={
        <>
          <AdminResultBanner
            ko={language !== "en"}
            result={banner}
            extra={bannerExtra}
            onClose={() => {
              setBanner(null);
              setBannerExtra([]);
            }}
          />
          {hasPeriod ? <p className="text-[12px] text-sam-muted">{t("admin_community_members_period_note")}</p> : null}
        </>
      }
      bulkBar={
        <>
          {rows.length > 0 && state.status !== "loading" ? (
            <label className="flex items-center gap-2 px-1 text-[12px] text-sam-muted">
              <AdminManagementSelectionCheckbox
                role="header"
                state={selection.headerState}
                onToggle={selection.toggleAll}
                aria-label={t("admin_community_select_page_all")}
              />
              {t("admin_community_select_page_all")}
            </label>
          ) : null}
          {bulkBar}
        </>
      }
      footer={<CommunityListPagination lq={q} total={total} disabled={state.status === "loading"} />}
    >
      <CommunityListBody
        state={state}
        empty={rows.length === 0}
        lq={q}
        onRetry={reload}
        emptyMessage={t("admin_community_members_empty")}
        filteredEmptyMessage={t("admin_community_members_filtered_empty")}
      >
        <CommunityTable head={[
          "",
          t("admin_community_members_col_member"),
          t("admin_community_members_col_joined"),
          t("admin_community_members_col_posts"),
          t("admin_community_members_col_comments"),
          t("admin_community_members_col_reports_received"),
          t("admin_community_members_col_actions"),
          t("admin_community_members_col_account"),
          t("admin_community_members_col_points"),
          t("admin_community_members_col_last_activity"),
        ]}>
          {rows.map((r) => {
            const href = communityDetailHref(`/admin/community/members/${encodeURIComponent(r.user_id)}`, q.selfHref);
            const handle = r.dibay_id || r.username;
            const active = r.active_restrictions ?? [];
            return (
              <tr key={r.user_id} className="border-b border-sam-border-soft hover:bg-sam-app">
                <td className={COMMUNITY_TD}>
                  <AdminManagementSelectionCheckbox
                    role="row"
                    checked={selection.isSelected(r.user_id)}
                    onToggle={() => selection.toggleRow(r.user_id)}
                    aria-label={t("admin_info_share_scope_i_bulk_select_aria", { name: r.nickname?.trim() || handle || formatAdminShortId(r.user_id) })}
                  />
                </td>
                <td className={COMMUNITY_TD}>
                  <Link href={href} className="font-medium text-sam-info hover:underline">
                    {r.nickname?.trim() || t("admin_community_members_no_name")}
                  </Link>
                  {handle ? <div className="sam-text-xxs text-sam-muted">@{handle}</div> : null}
                </td>
                <td className={COMMUNITY_TD}>
                  {r.joined_at ? formatAdminManilaDateTime(r.joined_at).slice(0, 10) : "—"}
                </td>
                <td className={COMMUNITY_TD}>{num(r.post_count)}</td>
                <td className={COMMUNITY_TD}>{num(r.comment_count)}</td>
                <td className={COMMUNITY_TD}>{num(r.reports_received)}</td>
                <td className={COMMUNITY_TD}>
                  <div className="flex flex-wrap gap-1">
                    {active.map((a) => (
                      <AdminToneBadge key={a.id} tone="danger">
                        {restrictionUntilLabel(a.end_at, language)}
                      </AdminToneBadge>
                    ))}
                    {r.warning_count ? <AdminToneBadge tone="warning">{t("admin_community_members_warnings", { n: r.warning_count })}</AdminToneBadge> : null}
                    {active.length === 0 && !r.warning_count ? <span className="text-sam-muted">{t("common_none")}</span> : null}
                  </div>
                </td>
                <td className={COMMUNITY_TD}>
                  <CommunityStatusBadge domain="account_status" value={r.account_status} />
                </td>
                <td className={`${COMMUNITY_TD} whitespace-nowrap`}>{formatCommunityPoints(r.points)}</td>
                <td className={COMMUNITY_TD}>
                  <CommunityTimeCell iso={r.last_activity_at} />
                </td>
              </tr>
            );
          })}
        </CommunityTable>
      </CommunityListBody>

      {bulk ? (
        <CommunityActionSheet
          moderationReasons
          title={t(bulk.kind === "warning" ? "admin_community_mdetail_warn_title" : "admin_community_mdetail_restrict_title")}
          rows={[
            { label: t("admin_info_share_scope_i_bulk_targets"), value: t("admin_info_share_scope_i_bulk_selected", { n: bulk.ids.length }) },
            {
              label: t("admin_community_reports_member"),
              value: bulk.ids.slice(0, 5).map((id) => nameOf.get(id) ?? formatAdminShortId(id)).join(", ") + (bulk.ids.length > 5 ? " …" : ""),
            },
          ]}
          notice={t(bulk.kind === "warning" ? "admin_community_mdetail_notice_warning" : "admin_community_mdetail_notice_restrict")}
          reason={
            BULK_SANCTION_LEVEL === "L1"
              ? null
              : {
                  minLength: ADMIN_REASON_MIN_LENGTH,
                  placeholder: t(
                    bulk.kind === "warning"
                      ? "admin_community_mdetail_warning_reason_placeholder"
                      : "admin_community_mdetail_restrict_reason_placeholder"
                  ),
                }
          }
          destructive={bulk.kind !== "warning"}
          confirmLabel={t(bulk.kind === "warning" ? "admin_community_mdetail_send_warning_btn" : "admin_community_mdetail_restrict_btn")}
          onClose={() => setBulk(null)}
          onSubmit={async (reason) => {
            const { result, data } = await postCommunityBulkSanction(
              bulk.kind === "warning"
                ? { userIds: bulk.ids, kind: "warning", reason }
                : {
                    userIds: bulk.ids,
                    kind: "community_restriction",
                    restriction: bulkScope,
                    days: bulkDays === "forever" ? null : Number(bulkDays),
                    reason,
                  }
            );
            bulkResult.current = data;
            return result;
          }}
          onSettled={settleBulk}
        >
          {bulk.kind === "community_restriction" ? (
            <>
              <fieldset className="space-y-1">
                <legend className="sam-text-helper font-medium text-sam-fg">{t("admin_community_mdetail_scope")}</legend>
                {(["post", "comment", "all"] as const).map((v) => (
                  <label key={v} className="flex items-center gap-2 text-[13px]">
                    <input type="radio" name="bulk-restriction" checked={bulkScope === v} onChange={() => setBulkScope(v)} />
                    {adminCommunityLabel("restriction_scope", v, language !== "en").label}
                  </label>
                ))}
              </fieldset>
              <label className="block">
                <span className="sam-text-helper font-medium text-sam-fg">{t("admin_community_mdetail_period")}</span>
                <select
                  value={bulkDays}
                  onChange={(e) => setBulkDays(e.target.value)}
                  className="mt-1 block rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px]"
                >
                  {BULK_DAY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
        </CommunityActionSheet>
      ) : null}
    </CommunityListShell>
  );
}
