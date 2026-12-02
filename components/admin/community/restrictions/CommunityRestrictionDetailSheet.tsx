"use client";

/**
 * 활동 제한·경고 상세 시트 (설계 §4-3 C9 · §5-4 「활동 제한·경고」 · 시안 §4-3).
 * 버튼 줄: 닫기(왼쪽) / 기간 변경(L2) · 경고 철회(경고 L2) · 제한 해제(보조 L2) — 확인 시트는 이 시트를 닫고 띄운다(겹침 없음).
 *   기간 변경 → POST ./restrictions/:id/period { days, expectedEndAt, reason } (409 = 다른 관리자가 먼저 바꿈)
 *   경고 철회·제한 해제 → POST ./restrictions/:id/revoke { reason } (서버가 경고면 「경고 철회」로 기록·알림)
 */
import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { adminCommunityLabel } from "@/lib/admin/status-labels/community-status-labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { COMMUNITY_ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/community-admin/community-admin-reason";
import { COMMUNITY_RESTRICTION_DAY_OPTIONS } from "@/lib/admin/community-admin/community-sanction-input";
import { CommunityActionSheet, type CommunitySheetResult, type CommunitySheetSettle } from "@/components/admin/community/kit/CommunityAdminKit";
import { communityActionFetch } from "@/components/admin/community/reports/community-report-admin-shared";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export type CommunityRestrictionSheetRow = {
  id: string;
  user_id: string;
  user_nickname: string | null;
  user_label: string;
  kind: string;
  restriction: string | null;
  status: "active" | "expired" | "revoked";
  start_at: string | null;
  end_at: string | null;
  reason: string | null;
  created_by_label: string | null;
  created_at: string | null;
  revoked_at: string | null;
  revoked_by_label: string | null;
  revoke_reason: string | null;
  source_report_href: string | null;
};

const PHT = (iso: string | null | undefined) => (iso ? `${formatAdminManilaDateTime(iso)} PHT` : "—");

/** 기간 변경 오류 중 공통 문구가 없는 코드 */
const PERIOD_ERROR_KEY: Record<string, MessageKey> = {
  end_in_past: "admin_info_share_restrict_err_end_in_past",
  no_change: "admin_info_share_restrict_err_no_change",
  rpc_missing: "admin_info_share_restrict_err_rpc_missing",
};

function withMessage(result: CommunitySheetResult, t: Translate): CommunitySheetResult {
  if (result.ok) return result;
  const key = PERIOD_ERROR_KEY[result.code];
  return key ? { ...result, message: t(key) } : result;
}

/** 새 종료 시각 미리보기 = 시작 + 일수 (서버와 같은 계산) */
export function restrictionNewEndAt(startAt: string | null, days: number | null): string | null {
  if (days === null) return null;
  const base = startAt ? new Date(startAt).getTime() : Date.now();
  return new Date(base + days * 86_400_000).toISOString();
}

type Step = null | "period" | "withdraw" | "revoke";

export function CommunityRestrictionDetailSheet({
  row,
  canModerate,
  deniedReason,
  periodText,
  lastJsonRef,
  onClose,
  onSettled,
}: {
  row: CommunityRestrictionSheetRow;
  canModerate: boolean;
  deniedReason: string | null;
  periodText: (r: CommunityRestrictionSheetRow) => string;
  lastJsonRef: { current: Record<string, unknown> };
  onClose: () => void;
  /** 조치 끝 — 어떤 조치였는지(배너 문구용)와 결과 */
  onSettled: (step: "period" | "withdraw" | "revoke", kind: CommunitySheetSettle) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [step, setStep] = useState<Step>(null);
  const [days, setDays] = useState<string>("7");
  const isWarning = row.kind === "warning";
  const active = row.status === "active";
  const memberName = row.user_nickname?.trim() || row.user_label;
  const disabledTitle = canModerate ? undefined : (deniedReason ?? undefined);

  if (step === "period") {
    const n = days === "perm" ? null : Number(days);
    const newEnd = restrictionNewEndAt(row.start_at, n);
    return (
      <CommunityActionSheet
        title={t("admin_info_share_restrict_period_title")}
        rows={[
          { label: t("admin_community_restrict_col_member"), value: memberName },
          { label: t("admin_community_restrict_row_scope"), value: adminCommunityLabel("restriction_scope", row.restriction, ko).label },
          { label: t("admin_info_share_restrict_period_now"), value: periodText(row) },
          {
            label: t("admin_info_share_restrict_period_new_end"),
            value: newEnd ? PHT(newEnd) : t("admin_community_restrict_permanent"),
          },
        ]}
        notice={t("admin_info_share_restrict_period_notice")}
        reason={{ minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH, placeholder: t("admin_info_share_restrict_period_reason") }}
        ready={canModerate}
        confirmLabel={t("admin_info_share_restrict_period_button")}
        onClose={() => setStep(null)}
        onSubmit={async (reason) => {
          if (!canModerate) return { ok: false, status: 403, code: "forbidden" };
          const { result, json } = await communityActionFetch(
            `/api/admin/community/restrictions/${encodeURIComponent(row.id)}/period`,
            "POST",
            { days: n, expectedEndAt: row.end_at, reason }
          );
          lastJsonRef.current = json;
          return withMessage(result, t);
        }}
        onSettled={(kind) => onSettled("period", kind)}
      >
        <label className="flex flex-col gap-1 text-[12px] text-sam-muted">
          {t("admin_info_share_restrict_period_field")}
          <select
            value={days}
            onChange={(e) => setDays(e.target.value)}
            className="rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1.5 text-[13px] text-sam-fg"
          >
            {COMMUNITY_RESTRICTION_DAY_OPTIONS.map((d) => (
              <option key={d} value={String(d)}>
                {t("admin_info_share_restrict_period_from_start", { n: d })}
              </option>
            ))}
            <option value="perm">{t("admin_community_restrict_permanent")}</option>
          </select>
        </label>
      </CommunityActionSheet>
    );
  }

  if (step === "withdraw" || step === "revoke") {
    const withdraw = step === "withdraw";
    return (
      <CommunityActionSheet
        title={withdraw ? t("admin_info_share_restrict_withdraw_title") : t("admin_community_restrict_lift_title")}
        rows={[
          { label: t("admin_community_restrict_col_member"), value: memberName },
          ...(withdraw
            ? []
            : [
                { label: t("admin_community_restrict_row_scope"), value: adminCommunityLabel("restriction_scope", row.restriction, ko).label },
                { label: t("admin_community_restrict_col_period"), value: periodText(row) },
              ]),
          { label: t("admin_community_restrict_row_reason"), value: row.reason || "—" },
        ]}
        notice={withdraw ? t("admin_info_share_restrict_withdraw_notice") : t("admin_community_restrict_lift_notice")}
        reason={{
          minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH,
          placeholder: withdraw ? t("admin_info_share_restrict_withdraw_reason") : t("admin_community_restrict_lift_reason"),
        }}
        ready={canModerate}
        confirmLabel={withdraw ? t("admin_info_share_restrict_withdraw_button") : t("admin_community_restrict_lift_button")}
        onClose={() => setStep(null)}
        onSubmit={async (reason) => {
          if (!canModerate) return { ok: false, status: 403, code: "forbidden" };
          const { result, json } = await communityActionFetch(
            `/api/admin/community/restrictions/${encodeURIComponent(row.id)}/revoke`,
            "POST",
            { reason }
          );
          lastJsonRef.current = json;
          return result;
        }}
        onSettled={(kind) => onSettled(step, kind)}
      />
    );
  }

  return (
    <AdminDetailDrawer
      open
      onClose={onClose}
      ko={ko}
      title={isWarning ? t("admin_info_share_restrict_sheet_title_warning") : t("admin_info_share_restrict_sheet_title")}
      subtitle={memberName}
      dangerActions={
        <AdminActionButton variant="quiet" onClick={onClose} data-restriction-sheet-close="1">
          {adminCta("close", ko)}
        </AdminActionButton>
      }
      primaryActions={
        active ? (
          isWarning ? (
            <AdminActionButton
              variant="secondary"
              disabled={!canModerate}
              title={disabledTitle}
              onClick={() => setStep("withdraw")}
              data-restriction-sheet-withdraw="1"
            >
              {t("admin_info_share_restrict_withdraw_button")}
            </AdminActionButton>
          ) : (
            <>
              <AdminActionButton
                variant="secondary"
                disabled={!canModerate}
                title={disabledTitle}
                onClick={() => setStep("period")}
                data-restriction-sheet-period="1"
              >
                {t("admin_info_share_restrict_period_button")}
              </AdminActionButton>
              <AdminActionButton
                variant="secondary"
                disabled={!canModerate}
                title={disabledTitle}
                onClick={() => setStep("revoke")}
                data-restriction-sheet-revoke="1"
              >
                {t("admin_community_restrict_lift_button")}
              </AdminActionButton>
            </>
          )
        ) : null
      }
    >
      <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]" data-restriction-sheet={row.id}>
        <dt className="text-sam-muted">{t("admin_community_restrict_col_member")}</dt>
        <dd>
          <Link href={`/admin/community/members/${encodeURIComponent(row.user_id)}`} className="text-sam-primary hover:underline">
            {memberName}
          </Link>
        </dd>
        <dt className="text-sam-muted">{t("admin_community_restrict_col_kind")}</dt>
        <dd>
          {adminCommunityLabel("sanction_kind", row.kind, ko).label}
          {!isWarning ? ` · ${adminCommunityLabel("restriction_scope", row.restriction, ko).label}` : ""}
        </dd>
        {!isWarning ? (
          <>
            <dt className="text-sam-muted">{t("admin_community_restrict_col_period")}</dt>
            <dd>{periodText(row)}</dd>
          </>
        ) : null}
        <dt className="text-sam-muted">{t("admin_community_restrict_col_status")}</dt>
        <dd>
          {isWarning
            ? row.revoked_at
              ? t("admin_info_share_restrict_warning_withdrawn")
              : t("admin_community_restrict_warning_badge")
            : adminCommunityLabel("restriction_state", row.status, ko).label}
        </dd>
        <dt className="text-sam-muted">{t("admin_community_restrict_col_reason")}</dt>
        <dd className="whitespace-pre-wrap">{row.reason || "—"}</dd>
        <dt className="text-sam-muted">{t("admin_community_restrict_col_actor")}</dt>
        <dd>
          {row.created_by_label ?? t("admin_community_restrict_admin")} · {PHT(row.created_at)}
        </dd>
        {row.revoked_at ? (
          <>
            <dt className="text-sam-muted">{t("admin_info_share_restrict_revoked_label")}</dt>
            <dd className="whitespace-pre-wrap">
              {t("admin_community_restrict_revoked_line", {
                reason: row.revoke_reason || "—",
                by: row.revoked_by_label ?? t("admin_community_restrict_admin"),
                at: PHT(row.revoked_at),
              })}
            </dd>
          </>
        ) : null}
        <dt className="text-sam-muted">{t("admin_community_restrict_col_source")}</dt>
        <dd>
          {row.source_report_href ? (
            <Link href={row.source_report_href} className="text-sam-primary hover:underline">
              {t("admin_community_restrict_view_report")}
            </Link>
          ) : (
            <span className="text-sam-muted">{t("admin_community_restrict_direct")}</span>
          )}
        </dd>
      </dl>
    </AdminDetailDrawer>
  );
}
