"use client";

/**
 * telRING › 신고·제재 › 채팅 이용 제한 (Owner 2026-12-02 「설계안과 시안대로 구현」 · 설계 §6-1·§6-3, 시안 「채팅 이용 제한」).
 * 원천 = `sanctions` (`sanction_type='chat_ban'`) — 같은 행이 회원 › 제재 기록에도 보인다.
 * 행 동작 = 「제한 해제」 1개(제한 중일 때만) → 시트 S9 해제. 새 제한은 방 상세 참여자 줄·신고 처리 시트에서 건다.
 * 검색·상태·페이지 = URL 상태.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminDateTime } from "@/components/admin/i18n/admin-date-locale";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminChatBanLiftSheet } from "@/components/admin/chats/AdminChatBanSheets";
import type { AdminChatSheetSettle } from "@/components/admin/chats/AdminChatActionSheet";
import { adminChatRoomDetailHref, adminUserDetailHref } from "@/lib/admin/chat-admin/admin-chat-links";
import { ADMIN_LIST_PAGE_SIZES, type AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import type { MessageKey } from "@/lib/i18n/messages";

type Row = {
  id: string;
  userId: string;
  userLabel: string | null;
  startAt: string | null;
  endAt: string | null;
  reason: string;
  createdByLabel: string | null;
  revokedAt: string | null;
  sourceReportId: string | null;
  sourceReportKind: string | null;
  /** 메신저 신고면 그 신고가 있는 방 id — 「원 신고 보기」 = 방 상세의 신고 칸 */
  sourceReportRoomId?: string | null;
  state: "active" | "ended" | "revoked";
};

const STATUSES = ["active", "ended", "revoked", "all"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_KEY: Record<Status, MessageKey> = {
  active: "admin_telring_restrictions_filter_active",
  ended: "admin_telring_restrictions_filter_ended",
  revoked: "admin_telring_restrictions_filter_revoked",
  all: "admin_telring_restrictions_filter_all",
};
const STATE_KEY: Record<Row["state"], MessageKey> = {
  active: "admin_telring_restrictions_state_active",
  ended: "admin_telring_restrictions_state_ended",
  revoked: "admin_telring_restrictions_state_revoked",
};
const TH = "px-3 py-2.5 text-left text-xs font-medium text-sam-muted";

type LoadState = { kind: "loading" } | { kind: "error"; code: string; httpStatus?: number } | { kind: "ready"; rows: Row[]; total: number };

function periodDays(row: Row): number | null {
  if (!row.endAt || !row.startAt) return null;
  return Math.max(1, Math.round((Date.parse(row.endAt) - Date.parse(row.startAt)) / 86_400_000));
}

export function AdminChatRestrictionsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const pathname = usePathname() ?? "/admin/chats/restrictions";
  const sp = useSearchParams();
  const spKey = sp?.toString() ?? "";
  const params = useMemo(() => new URLSearchParams(spKey), [spKey]);
  const status = (STATUSES as readonly string[]).includes(params.get("status") ?? "") ? (params.get("status") as Status) : "active";
  const q = (params.get("q") ?? "").trim();
  const sizeRaw = Number(params.get("size") ?? 20);
  const size: AdminListPageSize = (ADMIN_LIST_PAGE_SIZES as readonly number[]).includes(sizeRaw) ? (sizeRaw as AdminListPageSize) : 20;
  const page = Math.max(1, Math.floor(Number(params.get("page") ?? 1)) || 1);
  const returnTo = `${pathname}${spKey ? `?${spKey}` : ""}`;
  const [draft, setDraft] = useState(q);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const [lifting, setLifting] = useState<Row | null>(null);
  const [result, setResult] = useState<{ ok: true; message: string } | null>(null);

  useEffect(() => setDraft(q), [q]);

  const navigate = useCallback(
    (patch: Record<string, string | number | null>) => {
      const next = new URLSearchParams(spKey);
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === "" || (k === "status" && v === "active") || (k === "page" && v === 1)) next.delete(k);
        else next.set(k, String(v));
      }
      const qs = next.toString();
      router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
    },
    [pathname, router, spKey]
  );

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    const api = new URLSearchParams({ status, limit: String(size), offset: String((page - 1) * size) });
    if (q) api.set("q", q);
    fetch(`/api/admin/chat/restrictions?${api.toString()}`, { cache: "no-store", credentials: "include" })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as { ok?: boolean; rows?: Row[]; total?: number; error?: string } | null;
        if (cancelled) return;
        if (!res.ok || !json?.ok) {
          setState({ kind: "error", code: json?.error || "load_failed", httpStatus: res.status });
          return;
        }
        setState({ kind: "ready", rows: json.rows ?? [], total: json.total ?? 0 });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "error", code: "network_error" });
      });
    return () => {
      cancelled = true;
    };
  }, [page, q, reload, size, status]);

  const onSettled = (kind: AdminChatSheetSettle) => {
    setLifting(null);
    setResult({
      ok: true,
      message: kind === "done" ? t("admin_chat_sheet_done") : kind === "stale" ? t("admin_chat_sheet_stale") : t("admin_chat_sheet_gone"),
    });
    setReload((n) => n + 1);
  };

  const filtered = Boolean(q) || status !== "active";

  return (
    <div className="space-y-4 p-4 md:p-6" data-admin-surface="live" data-admin-domain="messenger" data-testid="admin-chat-restrictions">
      <AdminPageHeader titleKey="admin_menu_chat_restrictions" description={t("admin_telring_restrictions_desc")} />
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      <AdminFilterBar
        ko={ko}
        draft={{ q: draft, from: "", to: "" }}
        onDraftChange={(p) => {
          if (p.q !== undefined) setDraft(p.q);
        }}
        onSubmit={() => navigate({ q: draft, page: 1 })}
        onReset={() => navigate({ q: null, status: null, page: 1 })}
        pending={state.kind === "loading"}
        showPeriod={false}
        searchPlaceholder={t("admin_telring_restrictions_search")}
        status={{
          value: status === "all" ? "" : status,
          onChange: (v) => navigate({ status: v || "all", page: 1 }),
          label: t("admin_telring_restrictions_col_state"),
          options: STATUSES.map((st) => ({ value: st === "all" ? "" : st, label: t(STATUS_KEY[st]) })),
        }}
      />
      {state.kind === "loading" ? <AdminLoadingState ko={ko} /> : null}
      {state.kind === "error" ? (
        <AdminErrorState ko={ko} code={state.code} httpStatus={state.httpStatus} onRetry={() => setReload((n) => n + 1)} />
      ) : null}
      {state.kind === "ready" && state.rows.length === 0 ? (
        <AdminEmptyState
          ko={ko}
          message={filtered ? t("admin_telring_restrictions_empty_filtered") : t("admin_telring_restrictions_empty")}
          onReset={filtered ? () => navigate({ q: null, status: null, page: 1 }) : undefined}
        />
      ) : null}
      {state.kind === "ready" && state.rows.length > 0 ? (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[820px] border-collapse sam-text-body">
            <thead>
              <tr className="border-b border-sam-border bg-sam-app">
                <th className={TH}>{t("admin_telring_restrictions_col_member")}</th>
                <th className={TH}>{t("admin_telring_restrictions_col_period")}</th>
                <th className={TH}>{t("admin_telring_restrictions_col_until")}</th>
                <th className={TH}>{t("admin_telring_restrictions_col_reason")}</th>
                <th className={TH}>{t("admin_telring_restrictions_col_admin")}</th>
                <th className={TH}>{t("admin_telring_restrictions_col_state")}</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {state.rows.map((row) => {
                const days = periodDays(row);
                return (
                  <tr key={row.id} className="border-b border-sam-border/70 last:border-0" data-admin-chat-restriction={row.id}>
                    <td className="px-3 py-2.5 align-top">
                      <Link href={adminUserDetailHref(row.userId, returnTo)} className="text-signature underline">
                        {row.userLabel || "—"}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      {days == null ? t("admin_telring_s9_period_forever") : t("admin_telring_s9_period_days", { days })}
                    </td>
                    <td className="px-3 py-2.5 align-top text-sam-muted">
                      {row.endAt ? formatAdminDateTime(row.endAt, language) : t("admin_telring_s9_period_forever")}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span className="whitespace-pre-wrap">{row.reason || "—"}</span>
                      {row.sourceReportId ? (
                        <div className="mt-1">
                          <Link
                            href={
                              row.sourceReportRoomId
                                ? adminChatRoomDetailHref(row.sourceReportRoomId, null)
                                : `/admin/chats/reported?status=all&type=${encodeURIComponent(row.sourceReportKind ?? "all")}&target=${encodeURIComponent(row.userId)}`
                            }
                            className="sam-text-helper text-signature underline"
                          >
                            {t("admin_telring_restrictions_open_report")}
                          </Link>
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 align-top text-sam-muted">{row.createdByLabel || "—"}</td>
                    <td className="px-3 py-2.5 align-top">
                      <AdminToneBadge tone={row.state === "active" ? "danger" : "neutral"}>{t(STATE_KEY[row.state])}</AdminToneBadge>
                    </td>
                    <td className="px-3 py-2.5 text-right align-top">
                      {row.state === "active" ? (
                        <AdminActionButton variant="secondary" size="sm" disabled={lifting !== null} onClick={() => setLifting(row)}>
                          {t("admin_telring_action_chat_ban_lift")}
                        </AdminActionButton>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      ) : null}
      {state.kind === "ready" ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={state.total}
          onPageChange={(p) => navigate({ page: p })}
          onSizeChange={(s) => navigate({ size: s, page: 1 })}
        />
      ) : null}
      {lifting ? (
        <AdminChatBanLiftSheet
          sanctionId={lifting.id}
          memberLabel={lifting.userLabel || "—"}
          untilLabel={lifting.endAt ? formatAdminDateTime(lifting.endAt, language) : t("admin_telring_s9_period_forever")}
          onClose={() => setLifting(null)}
          onSettled={onSettled}
        />
      ) : null}
    </div>
  );
}
