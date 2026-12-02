"use client";

/**
 * 커뮤니티 문의 · 이의신청 (설계 §C-16 · §F-4) — 공통 고객지원 케이스(`support_cases`)의 커뮤니티 범위 화면.
 * 정보 공유(scope community) 범위판 (설계 v2 §5-3 S6 · §5-4 · 시안 §4-8): 문의 상세·답변 보내기·처리 완료·담당 지정을
 * 같은 화면의 시트(`CommunitySupportCaseSheet`, 공통 고객지원과 같은 API)에서 한다. 시트 = 주소 `caseId` (새로고침해도 열림).
 * 탭 건수(같은 범위·같은 조건, 탭별 `total`)·CSV 내보내기(지금 필터 그대로)도 정보 공유 범위에만.
 * 거래(scope trade)는 지금처럼 상담 화면(/admin/support/{id})으로 연다.
 * 재오픈·보관·우선순위·내부 메모는 공통 상담 화면에서 한다.
 * URL: type=appeal · status=waiting|waiting_user|resolved|all · q · reference_type/reference_id · page · size · caseId
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  COMMUNITY_TD,
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListBody,
  CommunityListPagination,
  CommunityListShell,
  CommunityTable,
  CommunityTabs,
  CommunityTimeCell,
  communityDetailHref,
  useCommunityListQuery,
  useCommunityQueryState,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { ADMIN_SUPPORT_TAB_LABEL_KEY, adminSupportStatusTone } from "@/components/admin/support/admin-support-status";
import type { AdminSupportTab } from "@/lib/support/support-case-types";
import { supportCategoryLabel } from "@/lib/support/support-display-labels";
import { supportAdminStatusLabel } from "@/lib/support/support-status-label";
import { resolveSupportReferenceAdminHref } from "@/lib/support/support-reference-admin-href";
import { useCommunityAdminJson } from "@/components/admin/community/members/use-community-admin-data";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { CommunitySupportCaseSheet } from "@/components/admin/community/support/CommunitySupportCaseSheet";

/** 주소 값(status=…) → 고객센터 탭 — 탭 이름·상태 색은 고객센터 콘솔과 같은 정의(`admin-support-status`, U-6) */
const STATUS_TAB: Record<string, AdminSupportTab> = {
  waiting: "ACTIONABLE",
  waiting_user: "WAITING_USER",
  resolved: "RESOLVED",
  all: "ALL",
};
const STATUS_KEYS = Object.keys(STATUS_TAB);
const SUPPORT_EXTRAS = ["reference_type", "reference_id"] as const;

/** 참조 대상 — 커뮤니티 화면 이름으로 */
const REFERENCE_LABEL: Record<string, MessageKey> = {
  COMMUNITY_POST: "admin_community_support_ref_post",
  COMMUNITY_COMMENT: "admin_community_support_ref_comment",
  COMMUNITY_REPORT: "admin_community_support_ref_report",
  COMMUNITY_SANCTION: "admin_community_support_ref_sanction",
  POINT_CHARGE_REQUEST: "admin_community_support_ref_charge",
  POINT_PROMOTION_ORDER: "admin_community_support_ref_promotion",
  TRADE_POST: "admin_community_support_ref_trade_post",
  TRADE_CHAT_ROOM: "admin_community_support_ref_trade_chat",
  TRADE_SANCTION: "admin_community_support_ref_trade_sanction",
};

/** 화면 범위 — 커뮤니티(기본) · 거래 (같은 support_cases, 범위 필터만 다름) */
export type SupportScope = "community" | "trade";

/** 참조는 해당 워크스페이스 화면으로 보낸다 (다른 관리 영역으로 나가지 않게) */
/**
 * 문의 「관련 대상」 링크. 최종 감사 L7: 거래 채팅방 = 그 방(`/admin/chats/trade?roomId=` → 방 상세) ·
 * 거래 제재 = 제재 화면에 제재 id 거름이 없어 그 회원(문의한 회원)의 제재 목록(`userId`)으로.
 */
export function referenceHref(
  scope: SupportScope,
  type: string | null,
  id: string | null,
  requesterUserId?: string | null
): string | null {
  if (!type || !id) return null;
  const enc = encodeURIComponent(id);
  // 충전 신청 — 거래는 원래 주소(옛 `chargeId` 는 충전 승인으로 이어받음), 정보 공유는 범위판(같은 충전 승인 부품 · 설계 v2 §5-2)
  if (type === "POINT_CHARGE_REQUEST")
    return scope === "trade"
      ? `/admin/trade/point-charges?status=all&chargeId=${enc}`
      : `/admin/community/point-charges?status=all&requestId=${enc}`;
  // 상위노출 주문(POINT_PROMOTION_ORDER) — 거래는 광고·배너 › 전체 광고 마켓 거름(마켓 재감사 v2 G-6, 옛 넘김 없이), 정보 공유는 광고 범위판(상위노출 묶음 · 그 주문 id 로 찾기 · 설계 §5-1 「밖으로 나감 0」)
  if (type === "POINT_PROMOTION_ORDER")
    return scope === "trade" ? "/admin/advertising/ads?group=promotion&domain=trade" : `/admin/community/ads?group=promotion&q=${enc}`;
  if (type === "TRADE_POST") return `/admin/products/${enc}`;
  if (type === "TRADE_SANCTION") {
    const uid = String(requesterUserId ?? "").trim();
    return uid
      ? `/admin/trade/restrictions?status=all&userId=${encodeURIComponent(uid)}`
      : `/admin/trade/restrictions?status=all`;
  }
  // G-6: 거래 채팅방 = 마켓 › 거래 채팅방 (메신저 메뉴 주소 아님) — 그 방 상세로 바로
  if (type === "TRADE_CHAT_ROOM") return `/admin/chats/trade?roomId=${enc}`;
  return resolveSupportReferenceAdminHref(type, id)?.href ?? null;
}

type CaseRow = {
  id: string;
  public_case_no: string;
  requester_user_id: string;
  requester_display_name: string | null;
  category: string;
  subject: string;
  reference_type: string | null;
  reference_id: string | null;
  status: string;
  assigned_admin_id: string | null;
  admin_unread_count: number;
  last_message_at: string;
  created_at: string;
};

type ListResponse = {
  ok?: boolean;
  error?: string;
  cases?: CaseRow[];
  total?: number;
  limit?: number;
  offset?: number;
  /** `tabCounts=1` 일 때 — 같은 범위·같은 조건(탭 제외)의 탭별 건수 (실패한 탭은 null) */
  tabCounts?: Partial<Record<AdminSupportTab, number | null>> | null;
};

export function AdminCommunitySupportPage({ scope = "community" }: { scope?: SupportScope } = {}) {
  const { safeT, t } = useI18n();
  /** 문의/이의신청 탭(`type`)은 [초기화] 후에도 유지 — 조회 조건 밖 키 */
  const tabQ = useCommunityQueryState();
  const q = useCommunityListQuery({ statuses: STATUS_KEYS, defaults: { status: "waiting" }, extras: SUPPORT_EXTRAS });
  const appeal = tabQ.get("type") === "appeal";
  const status = q.query.status || "all";
  const trade = scope === "trade";
  const refType = q.query.extras.reference_type;
  const refId = q.query.extras.reference_id;

  // Server-side pagination — `total` 은 현재 필터 기준 정확한 건수.
  const params = q.apiParams({ qKey: "search", period: false, omit: refType && refId ? [] : SUPPORT_EXTRAS });
  params.delete("status");
  params.set("group", scope);
  params.set("tab", STATUS_TAB[status] ?? "ALL");
  if (appeal) params.set("type", "appeal");
  /** 탭 건수는 목록 응답에 함께 (서버가 같은 범위·같은 조건으로 탭마다 센다 · 정보 공유 범위판만) */
  const listParams = new URLSearchParams(params);
  if (!trade) listParams.set("tabCounts", "1");
  const { state, reload } = useCommunityAdminJson<ListResponse>(`/api/admin/support/cases?${listParams.toString()}`);
  const rows = useMemo(() => state.data?.cases ?? [], [state]);
  const total = state.status === "ok" ? state.data.total ?? rows.length : null;

  /** 문의 상세 시트 = 주소 `caseId` (정보 공유 범위판만). 서버 재조회 없이 주소만 바꾼다. */
  const [caseId, setCaseIdState] = useState(() => (trade ? "" : tabQ.get("caseId").trim()));
  const setCaseId = (id: string) => {
    setCaseIdState(id);
    if (typeof window === "undefined") return;
    const next = new URLSearchParams(window.location.search);
    if (id) next.set("caseId", id);
    else next.delete("caseId");
    const qs = next.toString();
    // 첫 인자 null — Next 가 내부 상태를 복사해 useSearchParams·라우터 주소를 함께 맞춘다(현재 state 를 넘기면 동기화를 건너뜀).
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  };

  /**
   * 탭 건수 — 목록 API 가 `tabCounts=1` 로 같은 범위·같은 조건(탭 제외)의 탭별 건수를 함께 돌려준다
   * (예전: 탭마다 목록 API 를 따로 불러 화면 1회당 호출 약 5배 · 독립 재감사 2026-12-02). 다시 읽는 동안엔 직전 숫자 유지.
   */
  const tabCounts = trade ? null : state.data?.tabCounts ?? null;
  const counts: Record<string, number | null> = Object.fromEntries(
    STATUS_KEYS.map((key) => [key, tabCounts?.[STATUS_TAB[key]] ?? null])
  );
  const onSheetChanged = reload;

  /** CSV 내보내기 — 지금 필터 그대로(같은 목록 API 를 쪽 단위로 끝까지) */
  const buildCsv: CommunityCsvBuild = async () => {
    const all = await fetchAllAdminPages<CaseRow>(async (offset, limit) => {
      const p = new URLSearchParams(params);
      p.set("offset", String(offset));
      p.set("limit", String(limit));
      const res = await fetch(`/api/admin/support/cases?${p.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => null)) as ListResponse | null;
      if (!res.ok || !j?.ok) return null;
      return { rows: j.cases ?? [], total: typeof j.total === "number" ? j.total : null };
    }, 100);
    if (!all) return null;
    return {
      filename: `info-share-${appeal ? "appeals" : "inquiries"}-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        t("admin_info_share_scope_support_csv_case_no"),
        t("admin_info_share_scope_support_csv_subject"),
        t("admin_community_support_col_member"),
        t("admin_community_support_col_category"),
        t("admin_community_support_ref_filter"),
        t("admin_community_support_col_assignee"),
        t("admin_community_support_col_status"),
        t("admin_info_share_scope_support_csv_last"),
        t("admin_info_share_scope_support_csv_created"),
      ],
      rows: all.rows.map((c) => {
        const refKey = c.reference_type ? REFERENCE_LABEL[c.reference_type] : undefined;
        return [
          c.public_case_no,
          c.subject,
          c.requester_display_name?.trim() || "",
          supportCategoryLabel(safeT, c.category),
          c.reference_type ? (refKey ? t(refKey) : t("admin_community_support_ref_related")) : "",
          c.assigned_admin_id ? t("admin_community_support_assigned") : t("admin_community_support_unassigned"),
          supportAdminStatusLabel(c.status, t),
          c.last_message_at ? formatAdminManilaDateTime(c.last_message_at) : "",
          c.created_at ? formatAdminManilaDateTime(c.created_at) : "",
        ];
      }),
    };
  };

  return (
    <CommunityListShell
      title={
        appeal
          ? t("admin_community_support_title_appeal")
          : trade
            ? t("admin_community_support_title_trade")
            : t("admin_community_support_title_community")
      }
      description={
        appeal
          ? trade
            ? t("admin_community_support_desc_appeal")
            : t("admin_community_support_desc_appeal_community")
          : trade
            ? t("admin_community_support_desc_trade")
            : t("admin_community_support_desc_community")
      }
      actions={trade ? undefined : <CommunityCsvExportButton build={buildCsv} disabled={state.status === "loading"} />}
      tabs={
        <div className="space-y-2">
          <CommunityTabs
            value={appeal ? "appeal" : "inquiry"}
            onChange={(v) => tabQ.set({ type: v === "appeal" ? "appeal" : null })}
            tabs={[
              {
                value: "inquiry",
                label: trade ? t("admin_community_support_title_trade") : t("admin_community_support_title_community"),
              },
              { value: "appeal", label: t("admin_community_support_title_appeal") },
            ]}
          />
          <CommunityTabs
            value={status}
            onChange={(v) => q.setStatus(v === "all" ? "" : v)}
            tabs={STATUS_KEYS.map((value) => ({
              value,
              label: t(ADMIN_SUPPORT_TAB_LABEL_KEY[STATUS_TAB[value]]),
              count: trade ? null : counts[value] ?? null,
            }))}
          />
        </div>
      }
      filterBar={
        <CommunityFilterBar lq={q} showPeriod={false} searchPlaceholder={t("admin_community_support_search_placeholder")} pending={state.status === "loading"}>
          {refType && refId ? (
            <CommunityFilterField label={t("admin_community_support_ref_filter")}>
              <span className="flex h-10 items-center gap-2 text-[13px] text-sam-fg">
                {t("admin_community_support_ref_only", {
                  target: REFERENCE_LABEL[refType] ? t(REFERENCE_LABEL[refType]) : t("admin_community_support_ref_selected"),
                })}
                <AdminActionButton
                  variant="quiet"
                  size="sm"
                  onClick={() => q.patch({ extras: { reference_type: "", reference_id: "" } })}
                >
                  {t("admin_community_support_filter_clear")}
                </AdminActionButton>
              </span>
            </CommunityFilterField>
          ) : null}
        </CommunityFilterBar>
      }
      footer={<CommunityListPagination lq={q} total={total} disabled={state.status === "loading"} />}
    >
      <CommunityListBody
        state={state}
        empty={rows.length === 0}
        lq={q}
        onRetry={reload}
        emptyMessage={
          appeal
            ? t("admin_community_support_empty_appeal")
            : trade
              ? t("admin_community_support_empty_trade")
              : t("admin_community_support_empty_community")
        }
      >
        <CommunityTable head={[
          t("admin_community_support_col_case"),
          t("admin_community_support_col_member"),
          t("admin_community_support_col_category"),
          t("admin_community_support_ref_filter"),
          t("admin_community_support_col_assignee"),
          t("admin_community_support_col_status"),
          t("admin_community_support_col_last_message"),
        ]}>
          {rows.map((c) => {
            const refHref = referenceHref(scope, c.reference_type, c.reference_id, c.requester_user_id);
            const refKey = c.reference_type ? REFERENCE_LABEL[c.reference_type] : undefined;
            const refLabel = c.reference_type ? (refKey ? t(refKey) : t("admin_community_support_ref_related")) : null;
            return (
              <tr key={c.id} className="border-b border-sam-border-soft hover:bg-sam-app">
                <td className={`${COMMUNITY_TD} max-w-[22rem]`}>
                  {trade ? (
                    <Link
                      href={communityDetailHref(`/admin/support/${encodeURIComponent(c.id)}`, q.selfHref)}
                      className="font-medium text-sam-primary hover:underline"
                    >
                      {c.subject || t("admin_community_support_no_subject")}
                    </Link>
                  ) : (
                    <AdminActionButton
                      variant="quiet"
                      size="sm"
                      onClick={() => setCaseId(c.id)}
                      className="h-auto px-0 text-left font-medium text-sam-primary hover:underline"
                      data-community-support-open={c.id}
                    >
                      {c.subject || t("admin_community_support_no_subject")}
                    </AdminActionButton>
                  )}
                  <div className="text-[12px] text-sam-muted">
                    {c.public_case_no}
                    {c.admin_unread_count > 0 ? t("admin_community_support_new_messages", { n: c.admin_unread_count }) : ""}
                  </div>
                </td>
                <td className={COMMUNITY_TD}>
                  <Link
                    href={communityDetailHref(`${trade ? "/admin/trade/members/" : "/admin/community/members/"}${encodeURIComponent(c.requester_user_id)}`, q.selfHref)}
                    className="text-sam-primary hover:underline"
                  >
                    {c.requester_display_name?.trim() || t("admin_community_support_no_name")}
                  </Link>
                </td>
                <td className={COMMUNITY_TD}>{supportCategoryLabel(safeT, c.category)}</td>
                <td className={COMMUNITY_TD}>
                  {refLabel ? (
                    refHref ? (
                      <Link href={communityDetailHref(refHref, q.selfHref)} className="rounded-ui-rect border border-sam-border bg-sam-app px-2 py-1 text-[12px] font-medium text-sam-primary hover:underline">
                        {t("admin_community_support_view_ref", { target: refLabel })}
                      </Link>
                    ) : (
                      <span className="text-[12px] text-sam-muted">{refLabel}</span>
                    )
                  ) : (
                    <span className="text-sam-muted">—</span>
                  )}
                </td>
                <td className={COMMUNITY_TD}>{c.assigned_admin_id ? t("admin_community_support_assigned") : <span className="text-sam-muted">{t("admin_community_support_unassigned")}</span>}</td>
                <td className={COMMUNITY_TD}>
                  <AdminToneBadge tone={adminSupportStatusTone(c.status)}>{supportAdminStatusLabel(c.status, t)}</AdminToneBadge>
                </td>
                <td className={COMMUNITY_TD}>
                  <CommunityTimeCell iso={c.last_message_at || c.created_at} />
                </td>
              </tr>
            );
          })}
        </CommunityTable>
      </CommunityListBody>
      {trade ? null : (
        <CommunitySupportCaseSheet
          caseId={caseId || null}
          onClose={() => setCaseId("")}
          onChanged={onSheetChanged}
          memberHref={(userId) => communityDetailHref(`/admin/community/members/${encodeURIComponent(userId)}`, q.selfHref)}
          referenceLink={(c) => {
            const href = referenceHref(scope, c.reference_type, c.reference_id, c.requester_user_id);
            if (!href || !c.reference_type) return null;
            const key = REFERENCE_LABEL[c.reference_type];
            return {
              href: communityDetailHref(href, q.selfHref),
              label: t("admin_community_support_view_ref", { target: key ? t(key) : t("admin_community_support_ref_related") }),
            };
          }}
        />
      )}
    </CommunityListShell>
  );
}
