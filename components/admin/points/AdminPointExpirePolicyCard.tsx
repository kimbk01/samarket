"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { pointExpireCycleLabel, pointLedgerTypeLabel } from "@/components/admin/points/admin-points-notifications-i18n";
import type { PointExpirePolicy, PointExpireRunCycle } from "@/lib/types/point-expire";
import { adminFetch } from "@/lib/admin/admin-fetch-client";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";

interface AdminPointExpirePolicyCardProps {
  policy: PointExpirePolicy;
  onSaved?: () => void;
  /** 접근표 쓰기 권한 — false 면 수정·저장 비활성 (서버 가드는 그대로). */
  actionAllowed?: boolean;
}

export function AdminPointExpirePolicyCard({
  policy,
  onSaved,
  actionAllowed = true,
}: AdminPointExpirePolicyCardProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);
  const [form, setForm] = useState({
    expireAfterDays: policy.expireAfterDays,
    autoExpireEnabled: policy.autoExpireEnabled,
    runCycle: policy.runCycle,
    adminMemo: policy.adminMemo ?? "",
  });

  const save = async () => {
    if (busy || !actionAllowed) return;
    // R2 — 포인트 정책 저장 = pointPolicySave(L2): 확인 + 사유 → API `reason` → 감사 기록.
    const c = await confirmAdminAction({
      level: adminActionLevel("pointPolicySave"),
      ko,
      title: t("admin_points_save_expiry_policy"),
      description: t("admin_points_save_expiry_policy_it_applies_later", { policyName: policy.policyName }),
      confirmLabel: adminCta("save", ko),
    });
    if (!c.ok || !c.reason) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await adminFetch(`/api/admin/point-expire/policy/${policy.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expireAfterDays: form.expireAfterDays,
          autoExpireEnabled: form.autoExpireEnabled,
          runCycle: form.runCycle,
          adminMemo: form.adminMemo,
          reason: c.reason,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        setResult({ ok: false, code: j.error ?? "save_failed" });
        return;
      }
      setResult({ ok: true, message: t("admin_saved") });
      setEditing(false);
      onSaved?.();
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="sam-text-body font-medium text-sam-fg">{policy.policyName}</h3>
        <AdminActionButton
          variant="secondary"
          size="sm"
          disabled={!editing && !actionAllowed}
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? adminCta("cancel", ko) : adminCta("edit", ko)}
        </AdminActionButton>
      </div>
      {result ? (
        <div className="mt-2">
          <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
        </div>
      ) : null}
      {editing ? (
        <div className="mt-3 space-y-3 sam-text-body">
          <label className="block">
            <span className="text-sam-muted">{t("admin_points_expire_label_days")}</span>
            <input
              type="number"
              min={1}
              value={form.expireAfterDays}
              onChange={(e) => setForm((f) => ({ ...f, expireAfterDays: Number(e.target.value) || 1 }))}
              className="mt-1 w-full rounded border border-sam-border px-2 py-1.5"
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.autoExpireEnabled}
              onChange={(e) => setForm((f) => ({ ...f, autoExpireEnabled: e.target.checked }))}
            />
            <span>{t("admin_points_expire_label_auto_run")}</span>
          </label>
          <label className="block">
            <span className="text-sam-muted">{t("admin_points_expire_label_run_cycle")}</span>
            <select
              value={form.runCycle}
              onChange={(e) => setForm((f) => ({ ...f, runCycle: e.target.value as PointExpireRunCycle }))}
              className="mt-1 w-full rounded border border-sam-border px-2 py-1.5"
            >
              <option value="daily">{pointExpireCycleLabel(t, "daily")}</option>
              <option value="weekly">{pointExpireCycleLabel(t, "weekly")}</option>
              <option value="monthly">{pointExpireCycleLabel(t, "monthly")}</option>
            </select>
          </label>
          <label className="block">
            <span className="text-sam-muted">{t("admin_points_policy_label_admin_memo")}</span>
            <input
              type="text"
              value={form.adminMemo}
              onChange={(e) => setForm((f) => ({ ...f, adminMemo: e.target.value }))}
              className="mt-1 w-full rounded border border-sam-border px-2 py-1.5"
            />
          </label>
          <div className="flex justify-end">
            <AdminActionButton variant="primary" disabled={busy || !actionAllowed} onClick={() => void save()}>
              {adminCta("save", ko)}
            </AdminActionButton>
          </div>
        </div>
      ) : (
        <dl className="mt-2 grid grid-cols-2 gap-2 sam-text-body sm:grid-cols-3">
          <div>
            <dt className="text-sam-muted">{t("admin_points_expire_label_days")}</dt>
            <dd>{t("admin_points_unit_days", { count: policy.expireAfterDays })}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_expire_label_exclude_types")}</dt>
            <dd>
              {policy.excludeEntryTypes
                .map((type) =>
                  type === "bonus" ? t("admin_points_plans_label_bonus") : pointLedgerTypeLabel(t, type)
                )
                .join(", ") || "-"}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_expire_label_run_cycle")}</dt>
            <dd>{pointExpireCycleLabel(t, policy.runCycle)}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_expire_label_auto_run")}</dt>
            <dd>{policy.autoExpireEnabled ? t("admin_points_status_active") : t("admin_points_status_inactive")}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_expire_label_user_view")}</dt>
            <dd>{policy.allowUserView ? t("admin_points_allowed") : t("admin_points_denied")}</dd>
          </div>
        </dl>
      )}
      {/* 만료일은 적립 때 정해진다(원장 트리거 · 병합 전 재감사 결함 3) — 정책을 바꿔도 이미 쌓인 적립은 그대로 */}
      <p className="mt-2 sam-text-helper text-sam-muted" data-admin-point-expire-rule-note="1">
        {t("admin_points_expire_rule_applies_new_note")}
      </p>
      {!editing && policy.adminMemo ? (
        <p className="mt-2 sam-text-body-secondary text-sam-muted">{policy.adminMemo}</p>
      ) : null}
    </div>
  );
}
