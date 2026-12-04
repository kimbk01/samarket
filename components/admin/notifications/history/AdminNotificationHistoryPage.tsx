"use client";

/**
 * 알림 › 발송 내역 `/admin/notifications/history` (감사 2026-12-02 페이지 5 · 설계 「발송 내역」 · 시안 ③).
 * 출처 탭(전체 · 직접 보냄 · 이벤트 · 앱 업데이트 · 매장 공지 · 시험 푸시)은 주소 `source=` 로 유지한다.
 * 숫자 null = 「—」(기록 없음·다 세지 못함). 읽기 전용 화면이다.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminActionButton, actionClassName } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  HISTORY_DEFAULT_PAGE_SIZE,
  HISTORY_SOURCES,
  appReleaseTitle,
  parseHistoryQuery,
  type HistoryRow,
  type HistorySource,
} from "@/lib/admin/notification-history/history-model";
import { AppReleaseHistoryRecipientsModal } from "@/components/admin/notifications/history/AppReleaseHistoryRecipientsModal";
import type { MessageKey } from "@/lib/i18n/messages";
import { CAMPAIGN_ALL_TARGET_LABEL_KEYS } from "@/lib/admin/notification-campaigns/campaign-display-labels";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

export const HISTORY_SOURCE_LABEL: Record<HistorySource, MessageKey> = {
  direct: "admin_notif_hist_source_direct",
  event: "admin_notif_hist_source_event",
  app_release: "admin_notif_hist_source_app_release",
  owner_notice: "admin_notif_hist_source_owner_notice",
  test_push: "admin_notif_hist_source_test_push",
};

/** 시안 ③ — 탭 건수는 직접 보냄·이벤트·앱 업데이트·매장 공지에만 */
const COUNTED_SOURCES: ReadonlySet<HistorySource> = new Set(["direct", "event", "app_release", "owner_notice"]);

/** 받는 사람 — 알림 보내기 작성 창·목록·상세와 같은 단일 정의 */
const TARGET_TYPE_LABEL = CAMPAIGN_ALL_TARGET_LABEL_KEYS;

const OWNER_AUDIENCE_LABEL: Record<string, MessageKey> = {
  store_owners: "admin_app_notice_audience_store_owners",
  store_owners_approved: "admin_app_notice_audience_store_owners_approved",
};

const LINK_LABEL: Record<HistorySource, MessageKey> = {
  direct: "admin_notif_hist_link_direct",
  event: "admin_notif_hist_link_event",
  app_release: "admin_notif_hist_link_recipients",
  owner_notice: "admin_notif_hist_link_owner_notice",
  test_push: "admin_notif_hist_link_test_push",
};

type HistoryResponse = {
  ok?: boolean;
  error?: string;
  rows?: HistoryRow[];
  total?: number;
  page?: number;
  counts?: Partial<Record<HistorySource, number>>;
  truncated?: boolean;
};

export function AdminNotificationHistoryPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const pathname = usePathname() ?? "/admin/notifications/history";
  const searchParams = useSearchParams();
  const query = useMemo(() => {
    const q = parseHistoryQuery(new URLSearchParams(searchParams?.toString() ?? ""));
    return { ...q, pageSize: HISTORY_DEFAULT_PAGE_SIZE };
  }, [searchParams]);

  const [data, setData] = useState<HistoryResponse | null>(null);
  const [err, setErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [recipientsRow, setRecipientsRow] = useState<HistoryRow | null>(null);
  /** 출처 탭 숫자 — 서버는 고른 출처만 읽으므로(9단계 NS8) 앞서 받은 숫자를 합쳐 둔다 */
  const [knownCounts, setKnownCounts] = useState<Partial<Record<HistorySource, number>>>({});

  /** 마지막으로 보낸 요청 번호 — 탭·쪽을 빨리 바꿔 앞 응답이 늦게 와도 뒤 화면을 덮지 않게 한다. */
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setErr(null);
    try {
      const sp = new URLSearchParams({ source: query.source, page: String(query.page), pageSize: String(query.pageSize) });
      const res = await fetch(`/api/admin/notification-history?${sp}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as HistoryResponse;
      if (seq !== loadSeq.current) return;
      if (!res.ok || !j.ok) {
        setErr({ code: j.error ?? "load_failed", httpStatus: res.status });
        return;
      }
      setData(j);
      if (j.counts) setKnownCounts((prev) => ({ ...prev, ...j.counts }));
    } catch {
      if (seq === loadSeq.current) setErr({ code: "network_error" });
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [query.source, query.page, query.pageSize]);

  useEffect(() => {
    void load();
    return () => {
      // 화면을 떠나면 늦게 온 응답을 버린다.
      loadSeq.current += 1;
    };
  }, [load]);

  const goPage = (page: number) => {
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    if (page <= 1) next.delete("page");
    else next.set("page", String(page));
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };

  const counts = knownCounts;
  const rows = data?.rows ?? [];

  const subLine = (r: HistoryRow): string | null => {
    const s = r.sub;
    if (!s) return null;
    switch (s.kind) {
      case "text":
        return s.text;
      case "event_channels":
        return s.channels.map((c) => t(c === "push" ? "admin_notif_hist_channel_push" : "admin_notif_hist_channel_bell")).join(" · ");
      case "app_release":
        return s.note === "legacy_no_version"
          ? t("admin_notif_hist_note_legacy_no_version")
          : s.note === "no_release_record"
            ? t("admin_notif_hist_note_no_release_record")
            : null;
      case "owner_notice": {
        const result = t("admin_notif_hist_owner_result", {
          recipients: formatAdminNumber(s.recipients),
          failed: formatAdminNumber(s.failed),
        });
        return s.deleted ? `${t("admin_notif_hist_owner_deleted")} · ${result}` : result;
      }
      case "test_push":
        return s.failed > 0 ? t("admin_notif_hist_test_failed", { n: formatAdminNumber(s.failed) }) : null;
    }
  };

  const titleOf = (r: HistoryRow): string => (r.app_release ? appReleaseTitle(r.app_release) : r.title || "—");

  const audienceOf = (r: HistoryRow): string => {
    const a = r.audience;
    switch (a.kind) {
      case "target_type":
        return TARGET_TYPE_LABEL[a.value] ? t(TARGET_TYPE_LABEL[a.value]) : "—";
      case "old_version":
        return t("admin_notif_hist_aud_old_version");
      case "owner_audience":
        return a.value && OWNER_AUDIENCE_LABEL[a.value] ? t(OWNER_AUDIENCE_LABEL[a.value]) : "—";
      case "member":
        return a.name ?? t("admin_notif_hist_no_name");
    }
  };

  const num = (n: number | null) => (n == null ? "—" : formatAdminNumber(n));

  return (
    <div className="space-y-4 p-4">
      <AdminPageHeader titleKey="admin_menu_notifications_history" descriptionKey="admin_notif_hist_desc" />

      <AdminTabs
        ariaLabel={t("admin_notif_hist_th_source")}
        param="source"
        defaultValue="all"
        tabs={[
          { id: "all", label: t("admin_notif_hist_tab_all") },
          ...HISTORY_SOURCES.map((s) => ({
            id: s,
            label: t(HISTORY_SOURCE_LABEL[s]),
            count: COUNTED_SOURCES.has(s) && data && counts[s] != null ? counts[s] : null,
          })),
        ]}
      />

      {data?.truncated ? (
        <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg" role="status">
          {t("admin_notif_hist_truncated")}
        </p>
      ) : null}

      {loading && !data ? (
        <AdminLoadingState ko={ko} />
      ) : err ? (
        <AdminErrorState ko={ko} code={err.code} httpStatus={err.httpStatus} onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("admin_notif_hist_empty")} />
      ) : (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[880px] text-left text-sm" data-admin-notif-history="1">
            <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="whitespace-nowrap px-2 py-2">{t("admin_notif_hist_th_first_sent")}</th>
                <th className="whitespace-nowrap px-2 py-2">{t("admin_notif_hist_th_source")}</th>
                <th className="whitespace-nowrap px-2 py-2">{t("admin_notif_hist_th_content")}</th>
                <th className="whitespace-nowrap px-2 py-2">{t("admin_notif_hist_th_audience")}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{t("admin_notif_hist_th_received")}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{t("admin_notif_hist_th_read")}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{t("admin_notif_hist_th_push")}</th>
                <th className="whitespace-nowrap px-2 py-2">{t("admin_notif_hist_th_result")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const sub = subLine(r);
                return (
                  <tr key={r.key} className="border-b border-sam-border-soft align-top" data-history-source={r.source}>
                    <td className="whitespace-nowrap px-2 py-3 text-[13px]">{formatAdminManilaDateTime(r.first_at)}</td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <span className="inline-flex rounded-ui-rect border border-sam-border bg-sam-app px-1.5 py-0.5 text-[12px] font-medium text-sam-fg">
                        {t(HISTORY_SOURCE_LABEL[r.source])}
                      </span>
                    </td>
                    <td className="min-w-[220px] px-2 py-3">
                      <span className="font-medium text-sam-fg">{titleOf(r)}</span>
                      {sub ? <span className="block text-[12px] font-normal text-sam-muted">{sub}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 text-[13px]">
                      {r.audience.kind === "member" ? (
                        <Link href={`/admin/users/${encodeURIComponent(r.audience.user_id)}`} className="hover:underline">
                          {audienceOf(r)}
                        </Link>
                      ) : (
                        audienceOf(r)
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">{num(r.received)}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">{num(r.read)}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">{num(r.push_ok)}</td>
                    <td className="whitespace-nowrap px-2 py-3">
                      {r.link.kind === "href" ? (
                        <Link href={r.link.href} className={actionClassName("secondary", "", "sm")}>
                          {t(LINK_LABEL[r.source])}
                        </Link>
                      ) : (
                        <AdminActionButton variant="secondary" size="sm" onClick={() => setRecipientsRow(r)}>
                          {t(LINK_LABEL[r.source])}
                        </AdminActionButton>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}

      <AdminPagination
        ko={ko}
        page={data?.page ?? query.page}
        size={HISTORY_DEFAULT_PAGE_SIZE}
        total={data?.total ?? 0}
        disabled={loading}
        onPageChange={goPage}
      />

      {recipientsRow?.app_release ? (
        <AppReleaseHistoryRecipientsModal
          row={recipientsRow}
          title={titleOf(recipientsRow)}
          note={subLine(recipientsRow)}
          onClose={() => setRecipientsRow(null)}
        />
      ) : null}
    </div>
  );
}
