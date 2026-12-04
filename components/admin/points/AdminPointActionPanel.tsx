"use client";

import type { PointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { PointChargeRequest } from "@/lib/types/point";
import { useState } from "react";
import { resolveAdminApiErrorMessage } from "@/lib/admin/admin-api-error-i18n";
import { runPointChargeAction, type PointChargeAction } from "@/components/admin/points/point-charge-action-client";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";
import { formatAdminNumber, formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";

interface AdminPointActionPanelProps {
  request: PointChargeRequest;
  onActionSuccess: () => void | Promise<void>;
  /** 정보 공유 범위판 — 처리 API 에 `scope` (서버가 범위 밖 신청 403) */
  scope?: PointChargeAdminScope | null;
}

export function AdminPointActionPanel({
  request,
  onActionSuccess,
  scope = null,
}: AdminPointActionPanelProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // 권한 — 목록 화면(AdsConsoleChargesView)과 같은 판정. 권한을 읽는 중·없으면 버튼을 막는다 (설계 §5-4 · 최종 점검 2026-12-03)
  const pointAction = useAdminRouteAction("/admin/point-charges");
  const actDisabled = busy || !pointAction.allowed;
  // 승인·반려는 서버가 돈 처리 가드(재무 키)도 거친다 — 화면도 같은 판정 (병합 전 재감사 2026-12-04 결함 1). 보류는 point 가드만.
  const moneyAction = useAdminRouteAction(ADMIN_MONEY_ACTION_ROUTE);
  const decideDisabled = actDisabled || !moneyAction.allowed;
  const decideReason = pointAction.reason ?? moneyAction.reason ?? undefined;

  const canAct =
    request.requestStatus === "pending" ||
    request.requestStatus === "waiting_confirm" ||
    request.requestStatus === "on_hold";

  const doAction = async (action: PointChargeAction) => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const out = await runPointChargeAction({
        requestId: request.id,
        action,
        ko,
        scope,
        summary: `${request.userNickname} · ${formatAdminNumber(request.pointAmount)}P · ${formatAdminPhp(request.paymentAmount)} · ${request.depositorName || "-"}`,
      });
      if (!out.ok) {
        if (out.cancelled) return;
        // 다른 관리자가 먼저 처리함 → 안내 + 최신 상태 다시 불러오기 (설계 §5-4 409 규칙)
        if (out.error === "not_found_or_already_processed") {
          setErr(t("admin_info_share_c_stale_reloaded"));
          await onActionSuccess();
          return;
        }
        setErr(resolveAdminApiErrorMessage(out.error, t, "admin_points_err_action_failed"));
        return;
      }
      await onActionSuccess();
    } catch {
      // 네트워크 오류도 화면에 보인다 (예전엔 잡지 않아 아무 안내 없음)
      setErr(t("admin_points_err_action_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {err ? <p className="sam-text-helper text-sam-danger">{err}</p> : null}
      <div className="flex flex-wrap gap-2">
        {canAct && (
          <>
            <AdminActionButton variant="primary" disabled={decideDisabled} title={decideReason} onClick={() => void doAction("approve")}>
              {busy ? "…" : t("admin_points_action_approve")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" disabled={decideDisabled} title={decideReason} onClick={() => void doAction("reject")}>
              {t("admin_points_action_reject")}
            </AdminActionButton>
            {request.requestStatus !== "on_hold" && (
              <AdminActionButton variant="secondary" disabled={actDisabled} title={pointAction.reason ?? undefined} onClick={() => void doAction("hold")}>
                {t("admin_points_action_hold")}
              </AdminActionButton>
            )}
          </>
        )}
      </div>
    </div>
  );
}
