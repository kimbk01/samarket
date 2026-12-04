"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { buildAdminGiftOpsHref } from "@/lib/gift-certificate/admin-gift-ops-tabs";
import { buildAdminGiftListQuery } from "@/lib/gift-certificate/admin-gift-list-page";
import {
  adminGiftAuditEventMessageKey,
  adminGiftAuditTargetMessageKey,
} from "@/lib/gift-certificate/admin-gift-audit-labels";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { Sam } from "@/lib/ui/css-vars";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type AuditEvent = {
  id: string;
  eventType: string;
  at: string;
  entityType: string;
  entityId: string;
  operatorLabel: string | null;
  reason: string | null;
  reference: string | null;
};

function entityHref(e: AuditEvent): string | null {
  const type = (e.entityType || "").toLowerCase();
  const id = (e.entityId || "").trim();
  if (!id) return null;
  if (type === "product") return buildAdminGiftOpsHref({ tab: "products", extra: { id } });
  if (type === "instance") return buildAdminGiftOpsHref({ tab: "instances", extra: { id } });
  if (type === "application") return buildAdminGiftOpsHref({ tab: "applications", extra: { id } });
  if (type === "cash_out") return buildAdminGiftOpsHref({ tab: "history", finance: "external", extra: { id } });
  if (type === "conversion") return buildAdminGiftOpsHref({ tab: "history", finance: "store-cash", extra: { id } });
  if (type === "recovery") return buildAdminGiftOpsHref({ tab: "history", finance: "recovery", extra: { id } });
  return null;
}

/**
 * 처리 기록 탭 (플랫폼 감사 v3 §3-4) — 실제 `gift_admin_events` 만 · 서버 쪽 넘김·검색. 비면 「기록 없음」.
 */
export function AdminGiftAuditPanel({ q: initialQ, event }: { q: string; event: string }) {
  const { safeT, t, language } = useI18n();
  const ko = language !== "en";
  const [draft, setDraft] = useState(initialQ);
  const [q, setQ] = useState(initialQ);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<AdminListPageSize>(20);
  const [rows, setRows] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<"loading" | "error" | "data">("loading");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const qs = buildAdminGiftListQuery({ page, size, q, extra: { event } });
      const res = await fetch(`/api/admin/gift-certificates/audit-events?${qs}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; events?: AuditEvent[]; total?: number };
      if (!res.ok || !json.ok) {
        setState("error");
        return;
      }
      const list = json.events ?? [];
      setRows(list);
      setTotal(typeof json.total === "number" ? json.total : list.length);
      setState("data");
    } catch {
      setState("error");
    }
  }, [event, page, q, size]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4" data-admin-gift-audit="1">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(draft.trim());
        }}
      >
        <input
          className={`${Sam.input.base} min-h-[40px] min-w-0 flex-1 text-sm`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={safeT("gift_ops_audit_search_ph")}
        />
        <AdminActionButton type="submit" variant="primary">
          {adminCta("search", ko)}
        </AdminActionButton>
      </form>

      {state === "loading" ? <AdminLoadingState ko={ko} /> : null}
      {state === "error" ? <AdminErrorState ko={ko} code="load_failed" onRetry={() => void load()} /> : null}
      {state === "data" && rows.length === 0 ? <AdminEmptyState ko={ko} message={safeT("gift_ops_audit_empty")} /> : null}

      {state === "data" && rows.length > 0 ? (
        <>
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-sam-border text-[12px] text-sam-muted">
                  <th className="px-2 py-2">{safeT("gift_ops_audit_col_at")}</th>
                  <th className="px-2 py-2">{safeT("gift_ops_audit_col_event")}</th>
                  <th className="px-2 py-2">{safeT("gift_ops_audit_col_target")}</th>
                  <th className="px-2 py-2">{safeT("gift_ops_audit_col_reason")}</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const href = entityHref(e);
                  return (
                    <tr key={e.id} className="border-b border-sam-border/60 align-top" data-audit-event={e.eventType}>
                      <td className="whitespace-nowrap px-2 py-2 text-[13px]">{formatAdminManilaDateTime(e.at)}</td>
                      <td className="px-2 py-2">
                        <p className="font-semibold">{t(adminGiftAuditEventMessageKey(e.eventType))}</p>
                        {e.operatorLabel ? <p className="text-[12px] text-sam-muted">{e.operatorLabel}</p> : null}
                      </td>
                      <td className="px-2 py-2">{t(adminGiftAuditTargetMessageKey(e.entityType))}</td>
                      <td className="px-2 py-2 text-[13px] text-sam-muted">{e.reason || "—"}</td>
                      <td className="px-2 py-2">
                        {href ? (
                          <AdminActionLink variant="ghost" size="sm" href={href} data-audit-entity-link="1">
                            {safeT("gift_ops_cta_view_entity")}
                          </AdminActionLink>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </AdminManagementTableViewport>
          <AdminPagination
            ko={ko}
            page={page}
            size={size}
            total={total}
            onPageChange={setPage}
            onSizeChange={(next) => {
              setSize(next);
              setPage(1);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
