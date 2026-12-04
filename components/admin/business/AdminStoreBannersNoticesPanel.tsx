"use client";

/**
 * 어드민 감사 5단계 G1 — 매장 상세 「배너·공지」 탭.
 * 사장님이 올린 매장 배너(`store_banners`)·고객 공지(`store_notices`)를 보고 숨기기·다시 보이기·삭제한다.
 * API: GET·PATCH·DELETE `/api/admin/stores/[id]/banners` · `/notices` (쓰기 = business 키 + 사유 + 감사).
 * 쓰기 버튼은 누르는 순간 `useAdminWriteGuard("/admin/business")` 로 막는다 (사유 입력 전에 이유 표시).
 */
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { MessageKey } from "@/lib/i18n/messages";

type Kind = "banner" | "notice";

type ContentRow = {
  id: string;
  title?: string | null;
  body?: string | null;
  description?: string | null;
  image_url?: string | null;
  placement?: string | null;
  is_active?: boolean | null;
  start_at?: string | null;
  end_at?: string | null;
};

const PLACEMENT_KEYS: Record<string, MessageKey> = {
  store_top: "admin_s5a_placement_store_top",
  menu_top: "admin_s5a_placement_menu_top",
  review_top: "admin_s5a_placement_review_top",
  info_tab: "admin_s5a_placement_info_tab",
};

const TITLE_KEYS: Record<Kind, Record<"hide" | "show" | "delete", MessageKey>> = {
  banner: {
    hide: "admin_s5a_hide_banner_title",
    show: "admin_s5a_show_banner_title",
    delete: "admin_s5a_delete_banner_title",
  },
  notice: {
    hide: "admin_s5a_hide_notice_title",
    show: "admin_s5a_show_notice_title",
    delete: "admin_s5a_delete_notice_title",
  },
};

type ListState = { loading: boolean; rows: ContentRow[]; error: { code: string; status?: number } | null };
const EMPTY: ListState = { loading: true, rows: [], error: null };

function useContentList(storeId: string, kind: Kind, refreshKey: number): ListState {
  const [state, setState] = useState<ListState>(EMPTY);
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    const path = kind === "banner" ? "banners" : "notices";
    void fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/${path}`, { credentials: "include", cache: "no-store" })
      .then(async (r) => ({ status: r.status, j: ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown> }))
      .then(({ status, j }) => {
        if (cancelled) return;
        const list = j[path];
        if (!j.ok || !Array.isArray(list)) {
          setState((s) => ({ ...s, loading: false, error: { code: String(j.error ?? "load_failed"), status } }));
          return;
        }
        setState({ loading: false, rows: list as ContentRow[], error: null });
      })
      .catch(() => {
        if (!cancelled) setState((s) => ({ ...s, loading: false, error: { code: "network_error" } }));
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, kind, refreshKey]);
  return state;
}

export function AdminStoreBannersNoticesPanel({ storeId, onChanged }: { storeId: string; onChanged?: () => void }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const writeGuard = useAdminWriteGuard("/admin/business");
  const [refreshKey, setRefreshKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const banners = useContentList(storeId, "banner", refreshKey);
  const notices = useContentList(storeId, "notice", refreshKey);
  const reload = useCallback(() => setRefreshKey((k) => k + 1), []);

  const act = async (kind: Kind, row: ContentRow, op: "hide" | "show" | "delete") => {
    if (!writeGuard.allowed) return;
    const title = (row.title ?? "").trim() || t("admin_s5a_untitled");
    const c = await confirmAdminAction({
      level: adminActionLevel(op === "delete" ? "delete" : op === "hide" ? "sanction" : "liftSanction"),
      ko,
      title: t(TITLE_KEYS[kind][op], { title }),
      description:
        op === "delete" ? t("admin_s5a_delete_desc") : op === "hide" ? t("admin_s5a_hide_desc") : t("admin_s5a_show_desc"),
      confirmLabel:
        op === "delete" ? t("admin_s5a_action_delete") : op === "hide" ? t("admin_s5a_action_hide") : t("admin_s5a_action_show"),
      destructive: op !== "show",
    });
    if (!c.ok) return;
    const idKey = kind === "banner" ? "banner_id" : "notice_id";
    const path = kind === "banner" ? "banners" : "notices";
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/${path}`, {
        method: op === "delete" ? "DELETE" : "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          op === "delete"
            ? { [idKey]: row.id, reason: c.reason }
            : { [idKey]: row.id, is_active: op === "show", reason: c.reason }
        ),
      });
      const j = ((await res.json().catch(() => null)) ?? {}) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "action_failed", ko) });
        return;
      }
      await dibayAlert({ title: t("admin_s5a_done") });
      reload();
      onChanged?.();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setBusyId(null);
    }
  };

  const period = (r: ContentRow) =>
    r.start_at || r.end_at
      ? `${r.start_at ? formatAdminManilaDateTime(r.start_at) : "—"} ~ ${r.end_at ? formatAdminManilaDateTime(r.end_at) : "—"}`
      : t("admin_s5a_period_always");

  const renderList = (kind: Kind, state: ListState) => {
    if (state.loading && state.rows.length === 0) return <AdminLoadingState ko={ko} />;
    if (state.error) {
      return <AdminErrorState ko={ko} code={state.error.code} httpStatus={state.error.status} onRetry={reload} />;
    }
    if (state.rows.length === 0) {
      return (
        <AdminEmptyState ko={ko} message={kind === "banner" ? t("admin_s5a_empty_banners") : t("admin_s5a_empty_notices")} />
      );
    }
    return (
      <ul className="divide-y divide-sam-border-soft" data-admin-store-content-list={kind}>
        {state.rows.map((r) => {
          const active = r.is_active !== false;
          const busy = busyId === r.id;
          return (
            <li key={r.id} className="flex flex-wrap items-start gap-3 py-3" data-admin-store-content-row={r.id}>
              {kind === "banner" && r.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- 사장님이 올린 외부 저장소 이미지 미리보기
                <img src={r.image_url} alt="" className="h-14 w-24 shrink-0 rounded-ui-rect border border-sam-border object-cover" />
              ) : null}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="sam-text-body font-medium text-sam-fg">{(r.title ?? "").trim() || t("admin_s5a_untitled")}</span>
                  <AdminToneBadge tone={active ? "success" : "neutral"}>
                    {active ? t("admin_s5a_status_shown") : t("admin_s5a_status_hidden")}
                  </AdminToneBadge>
                  {kind === "notice" && r.placement ? (
                    <span className="sam-text-helper text-sam-muted">
                      {PLACEMENT_KEYS[r.placement] ? t(PLACEMENT_KEYS[r.placement]!) : r.placement}
                    </span>
                  ) : null}
                </div>
                {(kind === "notice" ? r.body : r.description) ? (
                  <p className="line-clamp-2 whitespace-pre-wrap sam-text-helper text-sam-muted">
                    {kind === "notice" ? r.body : r.description}
                  </p>
                ) : null}
                <p className="sam-text-xxs text-sam-meta">{period(r)}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <AdminGuardedButton
                  guardPath="/admin/business"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void act(kind, r, active ? "hide" : "show")}
                >
                  {active ? t("admin_s5a_action_hide") : t("admin_s5a_action_show")}
                </AdminGuardedButton>
                <AdminGuardedButton guardPath="/admin/business" variant="danger" size="sm" disabled={busy} onClick={() => void act(kind, r, "delete")}>
                  {t("admin_s5a_action_delete")}
                </AdminGuardedButton>
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="space-y-4" data-admin-store-content-tab="1">
      <p className="sam-text-helper text-sam-muted">{t("admin_s5a_content_desc")}</p>
      <AdminCard titleKey="admin_s5a_banners_title">{renderList("banner", banners)}</AdminCard>
      <AdminCard titleKey="admin_s5a_notices_title">{renderList("notice", notices)}</AdminCard>
    </div>
  );
}
