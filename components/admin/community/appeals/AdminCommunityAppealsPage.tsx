"use client";

/**
 * 정보 공유 › 이의신청 `/admin/community/appeals` (설계 §4-3 C10 · §5-3 S1 · §5-4 「이의신청」 · 시안 §4-3).
 * 이의신청 = 고객지원 문의 중 이의신청 분류 — 목록 `GET /api/admin/community/appeals`(탭 건수 함께) · 문의 대화·답변은 고객지원 API 그대로.
 * 머리: 새로고침 · CSV 내보내기 · 탭: 판정 대기 / 인정 / 기각 / 전체(건수) · 기간 줄(PHT from/to — 접수 시각, §5-4 공통 줄)
 * · 행 → 판정 시트(`?caseId=` — 지금 쪽에 없으면 단건 조회로 연다).
 */
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { supportAdminStatusLabel } from "@/lib/support/support-status-label";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  COMMUNITY_TD,
  CommunityAuthorCell,
  CommunityFilterBar,
  CommunityListBody,
  CommunityListPagination,
  CommunityListShell,
  CommunityTable,
  CommunityTabs,
  CommunityTimeCell,
  useCommunityListQuery,
  useCommunityQueryState,
  type CommunityListLoadState,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { CommunityBannerView, type CommunityBanner } from "@/components/admin/community/reports/community-report-admin-shared";
import {
  COMMUNITY_APPEAL_TABS,
  COMMUNITY_APPEAL_TAB_LABEL_KEY,
  parseCommunityAppealTab,
  type CommunityAppealCounts,
  type CommunityAppealRow,
  type CommunityAppealTab,
} from "@/components/admin/community/appeals/community-appeal-types";
import { CommunityAppealSheet, communityAppealTargetText } from "@/components/admin/community/appeals/CommunityAppealSheet";

const EMPTY_KEY: Record<CommunityAppealTab, MessageKey> = {
  pending: "admin_info_share_appeal_empty_pending",
  accepted: "admin_info_share_appeal_empty_accepted",
  rejected: "admin_info_share_appeal_empty_rejected",
  all: "admin_info_share_appeal_empty_all",
};

export function AdminCommunityAppealsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const qs = useCommunityQueryState();
  const lq = useCommunityListQuery({});
  /** 판정 쓰기 = 접근표 action community("moderation") (서버는 moderation + support 확인) */
  const action = useAdminRouteAction("/admin/community/appeals");

  const tab: CommunityAppealTab = parseCommunityAppealTab(qs.get("tab")) ?? "pending";
  const caseId = qs.get("caseId");
  const page = lq.query.page;
  const pageSize = lq.query.size;

  const [rows, setRows] = useState<CommunityAppealRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<CommunityAppealCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(null);
  const [banner, setBanner] = useState<CommunityBanner>(null);

  /** 기간 줄 = 다른 정보 공유 목록과 같은 `useCommunityListQuery` from/to(PHT) · (호환) period */
  const periodApi = lq.apiParams();
  const periodKey = ["period", "from", "to"].map((k) => `${k}=${periodApi.get(k) ?? ""}`).join("&");
  const url = useCallback(
    (tb: CommunityAppealTab, limit: number, offset: number) => {
      const sp = new URLSearchParams({ tab: tb, limit: String(limit), offset: String(offset) });
      for (const part of periodKey.split("&")) {
        const [k, v] = part.split("=");
        if (v) sp.set(k, v);
      }
      return `/api/admin/community/appeals?${sp.toString()}`;
    },
    [periodKey]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(url(tab, pageSize, (page - 1) * pageSize), { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        rows?: CommunityAppealRow[];
        total?: number;
        counts?: CommunityAppealCounts;
        error?: string;
      };
      if (!res.ok || !j.ok) {
        // 실패해도 직전 목록은 지우지 않는다
        setLoadErr({ code: j.error ?? `http_${res.status}`, status: res.status });
        return;
      }
      setLoadErr(null);
      setRows(j.rows ?? []);
      setTotal(Number(j.total ?? 0));
      setCounts(j.counts ?? null);
    } catch {
      setLoadErr({ code: "network_error", status: 0 });
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, tab, url]);

  useEffect(() => {
    void load();
  }, [load, lq.refreshKey]);

  const decisionLabel = (r: CommunityAppealRow) =>
    r.decision ? t(r.decision.decision === "accepted" ? "admin_info_share_appeal_decision_accepted" : "admin_info_share_appeal_decision_rejected") : t("admin_info_share_appeal_decision_pending");

  const buildCsv: CommunityCsvBuild = async () => {
    const all = await fetchAllAdminPages<CommunityAppealRow>(async (offset, limit) => {
      const res = await fetch(url(tab, limit, offset), { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; rows?: CommunityAppealRow[]; total?: number } | null;
      if (!res.ok || !j?.ok) return null;
      return { rows: j.rows ?? [], total: typeof j.total === "number" ? j.total : null };
    }, 100);
    if (!all) return null;
    return {
      filename: `info-share-appeals-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        t("admin_info_share_appeal_csv_case_no"),
        t("admin_info_share_appeal_csv_member"),
        t("admin_community_csv_col_member_id"),
        t("admin_info_share_appeal_csv_target"),
        t("admin_info_share_appeal_csv_received"),
        t("admin_info_share_appeal_csv_case_status"),
        t("admin_info_share_appeal_csv_decision"),
        t("admin_info_share_appeal_csv_decision_reason"),
        t("admin_info_share_appeal_csv_decided_by"),
        t("admin_info_share_appeal_csv_decided_at"),
      ],
      rows: all.rows.map((r) => [
        r.public_case_no,
        r.requester_display_name ?? "",
        r.requester_user_id,
        communityAppealTargetText(r, t, ko),
        formatAdminManilaDateTime(r.created_at),
        supportAdminStatusLabel(r.status, t),
        decisionLabel(r),
        r.decision?.reason ?? "",
        r.decision?.decided_by_nickname ?? "",
        r.decision ? formatAdminManilaDateTime(r.decision.decided_at) : "",
      ]),
    };
  };

  const listState: CommunityListLoadState = loadErr
    ? { status: "error", data: rows, code: loadErr.code, httpStatus: loadErr.status }
    : loading
      ? { status: "loading", data: rows }
      : { status: "ok", data: rows };

  // `?caseId=` 가 지금 쪽(탭·기간·페이지)에 없으면 단건 조회로 시트를 연다 (알림·다른 화면에서 온 주소)
  const inPage = caseId ? (rows ?? []).find((r) => r.id === caseId) ?? null : null;
  const [single, setSingle] = useState<{ id: string; row: CommunityAppealRow | null } | null>(null);
  const [singleTick, setSingleTick] = useState(0);
  useEffect(() => {
    if (!caseId || !rows || inPage) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/admin/community/appeals?${new URLSearchParams({ caseId }).toString()}`, {
          credentials: "include",
          cache: "no-store",
        });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; row?: CommunityAppealRow };
        if (!cancelled) setSingle({ id: caseId, row: res.ok && j.ok && j.row ? j.row : null });
      } catch {
        if (!cancelled) setSingle({ id: caseId, row: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caseId, rows, inPage, singleTick]);
  const selected = inPage ?? (caseId && single?.id === caseId ? single.row : null);

  return (
    <CommunityListShell
      title={t("admin_info_share_appeal_title")}
      description={t("admin_info_share_appeal_desc")}
      actions={
        <>
          <AdminActionButton variant="secondary" disabled={loading} onClick={() => void load()}>
            {t("admin_info_share_appeal_reload")}
          </AdminActionButton>
          <CommunityCsvExportButton build={buildCsv} disabled={loading} />
        </>
      }
      banner={
        <>
          {!action.allowed && action.reason ? (
            <p className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
              {t("admin_info_share_appeal_actions_disabled", { reason: action.reason })}
            </p>
          ) : null}
          <CommunityBannerView banner={banner} onClose={() => setBanner(null)} />
        </>
      }
      tabs={
        <CommunityTabs
          value={tab}
          onChange={(v) => qs.set({ tab: v === "pending" ? null : v, caseId: null })}
          tabs={COMMUNITY_APPEAL_TABS.map((x) => ({ value: x, label: t(COMMUNITY_APPEAL_TAB_LABEL_KEY[x]), count: counts?.[x] ?? null }))}
        />
      }
      filterBar={<CommunityFilterBar lq={lq} showSearch={false} pending={loading} />}
      footer={<CommunityListPagination lq={lq} total={rows ? total : null} disabled={loading} />}
    >
      <CommunityListBody
        state={listState}
        empty={!rows || rows.length === 0}
        lq={lq}
        onRetry={() => void load()}
        emptyMessage={tab === "pending" ? `${t(EMPTY_KEY.pending)} ${t("admin_info_share_appeal_empty_pending_hint")}` : t(EMPTY_KEY[tab])}
      >
        <CommunityTable
          head={[
            t("admin_info_share_appeal_col_member"),
            t("admin_info_share_appeal_col_target"),
            t("admin_info_share_appeal_col_received"),
            t("admin_info_share_appeal_col_case_status"),
            t("admin_info_share_appeal_col_decision"),
            t("admin_info_share_appeal_col_action"),
          ]}
        >
          {(rows ?? []).map((r) => (
            <tr
              key={r.id}
              data-appeal-row={r.id}
              className={`border-b border-sam-border-soft ${caseId === r.id ? "bg-sam-warning-soft" : ""}`}
            >
              <td className={COMMUNITY_TD}>
                <span className="flex flex-col gap-0.5">
                  <CommunityAuthorCell userId={r.requester_user_id} nickname={r.requester_display_name} handle={null} />
                  <span className="sam-text-xxs text-sam-muted">{r.public_case_no}</span>
                </span>
              </td>
              <td className={COMMUNITY_TD}>
                <p className="max-w-[18rem]">{communityAppealTargetText(r, t, ko)}</p>
              </td>
              <td className={`${COMMUNITY_TD} whitespace-nowrap`}>
                <CommunityTimeCell iso={r.created_at} />
              </td>
              <td className={COMMUNITY_TD}>{supportAdminStatusLabel(r.status, t)}</td>
              <td className={COMMUNITY_TD}>
                <AdminToneBadge tone={!r.decision ? "warning" : r.decision.decision === "accepted" ? "success" : "neutral"}>
                  {decisionLabel(r)}
                </AdminToneBadge>
              </td>
              <td className={COMMUNITY_TD}>
                <AdminActionButton variant="secondary" size="sm" onClick={() => qs.set({ caseId: r.id }, { keepPage: true })}>
                  {r.decision ? t("admin_info_share_appeal_open_view") : t("admin_info_share_appeal_open_decide")}
                </AdminActionButton>
              </td>
            </tr>
          ))}
        </CommunityTable>
      </CommunityListBody>

      {selected ? (
        <CommunityAppealSheet
          key={selected.id}
          row={selected}
          canDecide={action.allowed}
          deniedReason={action.reason ?? null}
          memberHref={`/admin/community/members/${encodeURIComponent(selected.requester_user_id)}`}
          onClose={() => qs.set({ caseId: null }, { keepPage: true })}
          onBanner={setBanner}
          onChanged={() => {
            void load();
            setSingleTick((n) => n + 1);
          }}
        />
      ) : null}
    </CommunityListShell>
  );
}
