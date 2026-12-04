"use client";

/**
 * 기획 프로모션 등록·수정 서랍 (플랫폼 감사 v3 §3-5 · 2026-12-02).
 * 매장은 이름으로 찾아 고른다(기존 `/api/admin/stores?page&status=approved&q=` 재사용 — 승인된 매장만 · UUID 직접 입력 없음).
 * 저장 = POST/PATCH `/api/admin/store-discovery/campaigns` (business 키 · 수정은 expected_updated_at CAS).
 */

import { useCallback, useEffect, useState } from "react";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  r5DeliveryStatusLabel,
  STORE_DISCOVERY_CAMPAIGN_TYPE_NAMESPACE,
} from "@/lib/admin/status-labels/r5-delivery-status-labels";
import { adminConflictReloadedMessage } from "@/lib/admin/operator-ux/operator-labels";
import {
  adminIsoToManilaInput,
  adminManilaInputToIso,
} from "@/lib/admin/operator-ux/admin-manila-datetime-input";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import type { MessageKey } from "@/lib/i18n/messages";

export type AdminDiscoveryCampaignRow = {
  id: string;
  store_id: string;
  store_name: string | null;
  campaign_type: string;
  title: string;
  body_copy?: string | null;
  start_at: string;
  end_at: string;
  is_active: boolean;
  /** CAS — 수정·노출 중지 시 expected_updated_at 으로 전송 */
  updated_at?: string | null;
  computed_state: "active" | "upcoming" | "expired" | "inactive";
};

type CampaignFormState = {
  storeId: string;
  storeName: string;
  campaignType: "event" | "promo";
  title: string;
  bodyCopy: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
};

const emptyForm = (): CampaignFormState => ({
  storeId: "",
  storeName: "",
  campaignType: "promo",
  title: "",
  bodyCopy: "",
  startAt: "",
  endAt: "",
  isActive: true,
});

const FIELD =
  "mt-1 block w-full rounded-ui-rect border border-sam-border bg-sam-app px-2 py-1.5 text-[16px] text-sam-fg";
const LABEL = "block text-[12px] text-sam-muted";

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid_window: "admin_store_discovery_campaigns_err_invalid_window",
  empty_title: "admin_store_discovery_campaigns_err_empty_title",
  invalid_start_at: "admin_store_discovery_campaigns_err_invalid_start_at",
  invalid_end_at: "admin_store_discovery_campaigns_err_invalid_end_at",
  store_not_found: "admin_store_discovery_campaigns_err_store_not_found",
  store_not_eligible: "admin_store_discovery_campaigns_err_store_not_eligible",
  missing_store_id: "admin_store_discovery_err_pick_store",
};

type StoreHit = { id: string; store_name: string };

export function AdminStoreDiscoveryCampaignDrawer({
  open,
  mode,
  row,
  canWrite,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: "create" | "edit";
  row: AdminDiscoveryCampaignRow | null;
  /** 쓰기 권한 (버튼은 `AdminGuardedButton` 이 끄고 이유를 보인다 — 여기서는 처리 함수의 조용한 방어) */
  canWrite: boolean;
  onClose: () => void;
  /** 저장·노출 중지 뒤 목록 새로고침 */
  onSaved: (message: string) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const typeLabel = (v: string) => r5DeliveryStatusLabel(STORE_DISCOVERY_CAMPAIGN_TYPE_NAMESPACE, v, ko);
  const [form, setForm] = useState<CampaignFormState>(emptyForm);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [storeQuery, setStoreQuery] = useState("");
  const [storeHits, setStoreHits] = useState<StoreHit[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setDirty(false);
    setStoreQuery("");
    setStoreHits(null);
    if (mode === "edit" && row) {
      setForm({
        storeId: row.store_id,
        storeName: row.store_name ?? "",
        campaignType: row.campaign_type === "promo" ? "promo" : "event",
        title: row.title,
        bodyCopy: row.body_copy ?? "",
        startAt: adminIsoToManilaInput(row.start_at),
        endAt: adminIsoToManilaInput(row.end_at),
        isActive: row.is_active,
      });
    } else {
      setForm(emptyForm());
    }
  }, [open, mode, row]);

  const patch = useCallback((p: Partial<CampaignFormState>) => {
    setForm((f) => ({ ...f, ...p }));
    setDirty(true);
  }, []);

  const errorMessage = (code: string | undefined): string => {
    const key = code ? ERROR_KEYS[code] : undefined;
    return t(key ?? "admin_store_discovery_campaigns_save_fail");
  };

  const handleConflict = (code: string | undefined): boolean => {
    if (!isAdminConflictErrorCode(code) && code !== "expected_updated_at_required") return false;
    onSaved(adminConflictReloadedMessage(code, ko));
    onClose();
    return true;
  };

  const searchStores = async () => {
    const q = storeQuery.trim();
    if (!q) return;
    setErr(null);
    try {
      // 재감사 2026-12-02: 승인된 매장만 · 서버 검색(최근 300곳 안에서만 찾던 비페이지 응답을 쓰지 않음)
      const params = new URLSearchParams({ page: "1", page_size: "20", status: "approved", q });
      const res = await fetch(`/api/admin/stores?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; stores?: StoreHit[] };
      if (!res.ok || !j.ok) {
        setStoreHits([]);
        setErr(t("admin_store_discovery_campaigns_save_fail"));
        return;
      }
      setStoreHits(Array.isArray(j.stores) ? j.stores.slice(0, 20) : []);
    } catch {
      setStoreHits([]);
    }
  };

  const onSave = async () => {
    if (!canWrite) return;
    if (mode === "create" && !form.storeId) {
      setErr(t("admin_store_discovery_err_pick_store"));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const common = {
        campaignType: form.campaignType,
        title: form.title,
        bodyCopy: form.bodyCopy.trim() || null,
        startAt: adminManilaInputToIso(form.startAt) ?? "",
        endAt: adminManilaInputToIso(form.endAt) ?? "",
        isActive: form.isActive,
      };
      const res = await fetch("/api/admin/store-discovery/campaigns", {
        method: mode === "create" ? "POST" : "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "create"
            ? { storeId: form.storeId, ...common }
            : { id: row?.id, ...common, expected_updated_at: row?.updated_at ?? null }
        ),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        if (mode === "edit" && handleConflict(json.error)) return;
        setErr(errorMessage(json.error));
        return;
      }
      onSaved(t("admin_store_discovery_campaigns_save_ok"));
      onClose();
    } catch {
      setErr(t("admin_store_discovery_campaigns_save_fail"));
    } finally {
      setBusy(false);
    }
  };

  const onStop = async () => {
    if (!row || !canWrite) return;
    const c = await confirmAdminAction({
      level: adminActionLevel("sanction"),
      ko,
      title: t("admin_stores_deactivate_campaign", { title: row.title }),
      description: t("admin_stores_campaign_stops_showing_to_customers_immediately"),
      confirmLabel: t("admin_store_discovery_action_stop"),
      destructive: true,
    });
    if (!c.ok) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/store-discovery/campaigns", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: row.id,
          isActive: false,
          reason: c.reason,
          expected_updated_at: row.updated_at ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        if (handleConflict(json.error)) return;
        setErr(errorMessage(json.error));
        return;
      }
      onSaved(t("admin_store_discovery_campaigns_save_ok"));
      onClose();
    } catch {
      setErr(t("admin_store_discovery_campaigns_save_fail"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminDetailDrawer
      open={open}
      onClose={onClose}
      ko={ko}
      dirty={dirty}
      pending={busy}
      title={t(mode === "create" ? "admin_store_discovery_drawer_create_title" : "admin_store_discovery_drawer_edit_title")}
      subtitle={mode === "edit" ? row?.store_name ?? undefined : undefined}
      primaryActions={
        <AdminGuardedButton guardPath="/admin/store-discovery" showReason variant="primary" disabled={busy} onClick={() => void onSave()}>
          {mode === "create" ? adminCta("create", ko) : adminCta("save", ko)}
        </AdminGuardedButton>
      }
      dangerActions={
        mode === "edit" && row?.is_active ? (
          <AdminGuardedButton guardPath="/admin/store-discovery" variant="secondary" disabled={busy} onClick={() => void onStop()}>
            {t("admin_store_discovery_action_stop")}
          </AdminGuardedButton>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {err ? <p className="text-[13px] text-sam-danger">{err}</p> : null}
        <div className={LABEL}>
          {t("admin_store_discovery_store_search_label")}
          {form.storeId ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[14px] text-sam-fg">
              <span className="font-medium">{form.storeName || t("admin_store_discovery_store_unnamed")}</span>
              {mode === "create" ? (
                <AdminActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => patch({ storeId: "", storeName: "" })}
                >
                  {t("admin_store_discovery_store_change")}
                </AdminActionButton>
              ) : null}
            </div>
          ) : (
            <div className="mt-1 space-y-2">
              <div className="flex flex-wrap gap-2">
                <input
                  className={`${FIELD} mt-0 min-w-0 flex-1`}
                  value={storeQuery}
                  placeholder={t("admin_store_discovery_store_search_placeholder")}
                  onChange={(e) => setStoreQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void searchStores();
                    }
                  }}
                />
                <AdminActionButton variant="secondary" onClick={() => void searchStores()}>
                  {adminCta("search", ko)}
                </AdminActionButton>
              </div>
              {storeHits && storeHits.length === 0 ? (
                <p className="text-[13px] text-sam-muted">{t("admin_store_discovery_store_search_empty")}</p>
              ) : null}
              {storeHits && storeHits.length > 0 ? (
                <ul className="divide-y divide-sam-border rounded-ui-rect border border-sam-border">
                  {storeHits.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 px-2 py-1.5 text-[13px] text-sam-fg">
                      <span className="min-w-0 truncate">{s.store_name || t("admin_store_discovery_store_unnamed")}</span>
                      <AdminActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => patch({ storeId: s.id, storeName: s.store_name })}
                      >
                        {t("admin_store_discovery_store_pick")}
                      </AdminActionButton>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={LABEL}>
            {t("admin_store_discovery_campaigns_field_type")}
            <select
              className={FIELD}
              value={form.campaignType}
              onChange={(e) => patch({ campaignType: e.target.value === "promo" ? "promo" : "event" })}
            >
              <option value="promo">{typeLabel("promo")}</option>
              <option value="event">{typeLabel("event")}</option>
            </select>
          </label>
          <label className={LABEL}>
            {t("admin_stores_visibility")}
            <select
              className={FIELD}
              value={form.isActive ? "true" : "false"}
              onChange={(e) => patch({ isActive: e.target.value === "true" })}
            >
              <option value="true">{t("admin_stores_visible")}</option>
              <option value="false">{t("admin_stores_hidden")}</option>
            </select>
          </label>
          <label className={`${LABEL} sm:col-span-2`}>
            {t("admin_store_discovery_campaigns_field_title")}
            <input className={FIELD} value={form.title} onChange={(e) => patch({ title: e.target.value })} />
          </label>
          <label className={`${LABEL} sm:col-span-2`}>
            {t("admin_store_discovery_campaigns_field_body")}
            <textarea
              className={`${FIELD} min-h-[64px]`}
              value={form.bodyCopy}
              onChange={(e) => patch({ bodyCopy: e.target.value })}
            />
          </label>
          <label className={LABEL}>
            {t("admin_stores_start_pht")}
            <input
              type="datetime-local"
              className={FIELD}
              value={form.startAt}
              onChange={(e) => patch({ startAt: e.target.value })}
            />
          </label>
          <label className={LABEL}>
            {t("admin_stores_end_pht")}
            <input
              type="datetime-local"
              className={FIELD}
              value={form.endAt}
              onChange={(e) => patch({ endAt: e.target.value })}
            />
          </label>
        </div>
      </div>
    </AdminDetailDrawer>
  );
}
