"use client";

import { withPointChargeAdminScope, type PointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { pointPaymentMethodLabel } from "@/components/admin/points/admin-points-notifications-i18n";
import { useCallback, useEffect, useState } from "react";
import type { PointChargeRequest } from "@/lib/types/point";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPointActionPanel } from "./AdminPointActionPanel";
import { resolveAdminApiErrorMessage } from "@/lib/admin/admin-api-error-i18n";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber, formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import Link from "next/link";
import { PointChargeBadge } from "@/components/points/PointChargeBadge";

interface AdminPointChargeDetailPageProps {
  requestId: string;
  /**
   * 범위판(정보 공유 `/admin/community/point-charges/[id]`) — 되돌아가기·회원 포인트 내역 링크를 범위판 주소로,
   * 광고·배너 작업 공간으로 나가는 「이 광고주의 광고」 링크는 그리지 않는다. 없으면 공통 화면 그대로.
   */
  scope?: { backHref: string; ledgerHrefPrefix: string; serviceScope?: PointChargeAdminScope };
}

export function AdminPointChargeDetailPage({
  requestId,
  scope,
}: AdminPointChargeDetailPageProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  /** 정보 공유 범위판 — 조회·메모·처리 API 에 `scope` (서버가 범위 밖 신청 403) */
  const serviceScope = scope?.serviceScope ?? null;

  const [request, setRequest] = useState<PointChargeRequest | null>(null);
  const [loading, setLoading] = useState(true);
  /** 불러오기 실패 — 404(신청 없음)와 구분 */
  const [loadError, setLoadError] = useState<{ code: string | null; httpStatus?: number } | null>(null);
  const [memoInput, setMemoInput] = useState("");
  const [memoBusy, setMemoBusy] = useState(false);
  const [memoErr, setMemoErr] = useState("");

  /**
   * `background` = 처리·메모 저장 뒤 다시 읽기 — 화면 전체를 「불러오는 중」으로 바꾸지 않는다.
   * 바꾸면 처리 패널이 화면에서 빠졌다 다시 그려져 그 안의 안내(다른 관리자가 먼저 처리함 등)가 사라진다 (운영 확인 2026-12-03).
   */
  const load = useCallback(async (opts?: { background?: boolean }) => {
    if (!opts?.background) setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(withPointChargeAdminScope(`/api/admin/point-charges/${requestId}`, serviceScope), {
        credentials: "include",
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        request?: PointChargeRequest;
      };
      if (!res.ok || json.ok === false || !json.request) {
        setRequest(null);
        if (res.status !== 404) setLoadError({ code: json.error ?? null, httpStatus: res.status });
        return;
      }
      setRequest(json.request);
      setMemoInput(json.request.adminMemo ?? "");
    } catch {
      setRequest(null);
      setLoadError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [requestId, serviceScope]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveMemo = async () => {
    setMemoBusy(true);
    setMemoErr("");
    try {
      const res = await fetch(withPointChargeAdminScope(`/api/admin/point-charges/${requestId}`, serviceScope), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ adminMemo: memoInput }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        setMemoErr(resolveAdminApiErrorMessage(j.error, t, "admin_points_err_action_failed"));
        return;
      }
      await load({ background: true });
    } catch {
      // 네트워크 오류도 메모 오류로 보인다 (최종 점검 2026-12-03)
      setMemoErr(t("admin_points_err_action_failed"));
    } finally {
      setMemoBusy(false);
    }
  };

  if (loading) {
    return <AdminLoadingState ko={ko} label={t("common_loading")} />;
  }

  if (loadError) {
    return <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.httpStatus} onRetry={() => void load()} />;
  }

  if (!request) {
    return <AdminEmptyState ko={ko} message={t("admin_points_charge_not_found")} />;
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader
        titleKey="admin_points_charge_page_detail"
        backHref={scope?.backHref ?? "/admin/advertising/charges?charge=point"}
      />
      <AdminPointActionPanel request={request} onActionSuccess={() => load({ background: true })} scope={serviceScope} />
      <AdminCard titleKey="admin_points_charge_card_request_info">
        <dl className="grid gap-2 sam-text-body">
          <div>
            <dt className="text-sam-muted">{t("admin_points_charge_th_applicant")}</dt>
            <dd>
              {request.userNickname} ({request.userId})
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_charge_label_product")}</dt>
            <dd>{request.planName}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_charge_label_payment_points")}</dt>
            <dd>
              {formatAdminPhp(request.paymentAmount)} → {formatAdminNumber(request.pointAmount)}P
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_charge_label_payment_method")}</dt>
            <dd>{pointPaymentMethodLabel(t, request.paymentMethod)}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_th_status")}</dt>
            <dd>
              <PointChargeBadge status={request.requestStatus} />
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_charge_th_depositor")}</dt>
            <dd>{request.depositorName || "-"}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_points_charge_label_dates")}</dt>
            <dd className="sam-text-body-secondary text-sam-muted">
              {formatAdminManilaDateTime(request.requestedAt)} PHT /{" "}
              {formatAdminManilaDateTime(request.updatedAt)} PHT
            </dd>
          </div>
          {request.approvedAt ? (
            <div>
              <dt className="text-sam-muted">{t("admin_points_charge_label_approved_at")}</dt>
              <dd className="text-sam-fg">
                {formatAdminManilaDateTime(request.approvedAt)} PHT
                {request.approvedByName ?? request.approvedBy ? ` · ${request.approvedByName ?? request.approvedBy}` : ""}
              </dd>
            </div>
          ) : null}
          {request.processedAt && request.requestStatus !== "approved" ? (
            <div>
              <dt className="text-sam-muted">{t("admin_points_charge_label_processed_at")}</dt>
              <dd className="text-sam-fg">
                {formatAdminManilaDateTime(request.processedAt)} PHT
                {request.processedByName ?? request.processedBy ? ` · ${request.processedByName ?? request.processedBy}` : ""}
              </dd>
            </div>
          ) : null}
          {request.verificationNote ? (
            <div data-point-charge-verification-note="1">
              <dt className="text-sam-muted">{t("admin_points_verification")}</dt>
              <dd className="break-all font-mono text-sam-fg">
                {request.verificationNote}
                {request.verificationNote.startsWith("apple:") ? (
                  <Link
                    href={`/admin/apple-iap?txn=${encodeURIComponent(request.verificationNote.slice("apple:".length))}`}
                    className="ml-2 font-sans text-sam-primary hover:underline"
                    data-point-charge-apple-link="1"
                  >
                    {t("apple_iap_admin_link_apple")}
                  </Link>
                ) : null}
              </dd>
            </div>
          ) : null}
          {/* R6-g — 반려 사유 */}
          {request.requestStatus === "rejected" ? (
            <div data-point-charge-reject-reason="1">
              <dt className="text-sam-muted">{t("admin_points_reject_reason")}</dt>
              <dd className="whitespace-pre-wrap text-sam-fg">{request.rejectReason?.trim() || "—"}</dd>
            </div>
          ) : null}
          {request.userMemo && (
            <div>
              <dt className="text-sam-muted">{t("admin_points_charge_label_user_memo")}</dt>
              <dd className="whitespace-pre-wrap text-sam-fg">{request.userMemo}</dd>
            </div>
          )}
        </dl>
      </AdminCard>
      <AdminCard titleKey="admin_points_admin_memo_card">
        <p className="mb-2 sam-text-helper text-sam-muted">
          {t("admin_points_internal_memo_never_shown_member_member")}
        </p>
        {memoErr ? <p className="mb-2 sam-text-helper text-sam-danger">{memoErr}</p> : null}
        <div className="flex gap-2">
          <input
            type="text"
            value={memoInput}
            onChange={(e) => setMemoInput(e.target.value)}
            placeholder={t("admin_points_admin_memo_ph")}
            className="flex-1 rounded border border-sam-border px-3 py-2 sam-text-body"
          />
          <AdminActionButton variant="secondary" disabled={memoBusy} onClick={() => void handleSaveMemo()}>
            {memoBusy ? "…" : t("common_save")}
          </AdminActionButton>
        </div>
        {request.adminMemo && (
          <p className="mt-2 sam-text-body-secondary text-sam-muted">{request.adminMemo}</p>
        )}
      </AdminCard>
      <AdminCard titleKey="admin_points_charge_card_manual_adjust">
        <p className="sam-text-body-secondary text-sam-muted">
          {t("admin_points_charge_manual_adjust_hint")}
        </p>
        <a
          href={`${scope?.ledgerHrefPrefix ?? "/admin/points/ledger?q="}${encodeURIComponent(request.userId)}`}
          className="mt-2 inline-block sam-text-body-secondary font-semibold text-sam-primary underline"
          data-admin-charge-ledger-link="1"
        >
          {t("admin_points_open_member_point_ledger")}
        </a>
        {/* 광고 원장 §2 반대 방향 (2026-11-07): 충전 상세 → 이 광고주(회원)의 광고 */}
        {scope ? null : <a href={`/admin/advertising/ads?advertiser=${encodeURIComponent(request.userId)}`} className="mt-2 ml-3 inline-block sam-text-body-secondary font-semibold text-sam-primary underline" data-admin-charge-advertiser-ads="1">{t("ads_ledger_sc_ads_of_advertiser")}</a>}
      </AdminCard>
    </div>
  );
}
