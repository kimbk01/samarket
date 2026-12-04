"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { formatFinanceAmount } from "@/lib/finance/presentation";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";
import { adminErrorMessage } from "@/lib/admin/ui/admin-error-message";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";

type ConfirmState = {
  op: "credit" | "debit";
  userId: string;
  memberLabel: string;
  amount: number;
  memo: string;
  balanceBefore: number;
  idempotencyKey: string;
};

/**
 * Minimal Point 지급/회수 panel — `/api/admin/points/adjust` (writer: `lib/admin/shared-handlers/admin-points-adjust.ts`).
 * Mutation only after confirmation.
 */
export function AdminPointAdjustPanel({
  onChanged,
  strictConfirm = false,
  initialUserId,
  initialMemberLabel,
  serviceDomain,
}: {
  onChanged?: () => void;
  /** 정보 공유 화면(포인트·회원 상세)에서 한 지급·회수 — 원장에 `community` 로 남긴다 (5단계 B). 없으면 공통 화면 그대로 */
  serviceDomain?: "community";
  /**
   * 회원 미리 채움 (정보 공유 4단계 C15 — 회원 상세 「포인트 지급」). 있으면 회원 ID·표시 이름 칸을 이 값으로 채운다
   * (값이 바뀌면 다시 채움). 없으면(재무 화면 등) 빈 칸 — 기존 동작 그대로.
   */
  initialUserId?: string;
  initialMemberLabel?: string;
  /** 정보 공유 포인트 화면 — L3(회원 재입력). 재무 등 다른 화면은 기존 L2 그대로 (설계 v2 §5-4). */
  strictConfirm?: boolean;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";

  const [userId, setUserId] = useState(initialUserId ?? "");
  const [memberLabel, setMemberLabel] = useState(initialMemberLabel ?? "");
  // 미리 채움 값이 나중에 오거나 바뀌면(회원 상세가 회원을 늦게 읽음) 칸을 다시 채운다 — 렌더 중 이전 값 비교(효과 없이)
  const [seeded, setSeeded] = useState({ userId: initialUserId, memberLabel: initialMemberLabel });
  if (seeded.userId !== initialUserId || seeded.memberLabel !== initialMemberLabel) {
    setSeeded({ userId: initialUserId, memberLabel: initialMemberLabel });
    if (initialUserId !== undefined) setUserId(initialUserId);
    if (initialMemberLabel !== undefined) setMemberLabel(initialMemberLabel);
  }
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useAdminToast();
  /**
   * 지급·회수 POST `points/adjust` = 돈 처리 단일 가드(재무 키 · 재감사 v2 §4-1). 판정은 이 패널 한 곳 —
   * 부르는 화면(포인트 장부·커뮤니티 포인트 시트·회원 상세 시트)이 따로 넘기지 않는다 (§4-5: 커뮤니티 시트는 판정이 없었다).
   */
  const moneyGuard = useAdminWriteGuard(ADMIN_MONEY_ACTION_ROUTE);
  const moneyAllowed = moneyGuard.allowed;

  const openConfirm = async (op: "credit" | "debit") => {
    if (!moneyAllowed) return;
    const uid = userId.trim();
    const amt = Math.trunc(Number(amount) || 0);
    if (!uid || amt < 1) {
      toast.error(t("admin_points_enter_member_amount"));
      return;
    }

    let target: ConfirmState | null = null;
    setBusy(true);
    try {
      const res = await fetch(
        // 정보 공유 5단계 D7: 정보 공유 화면은 같은 범위로 잔액을 읽는다 (`community` 키 관리자)
        `/api/admin/points/adjust?userId=${encodeURIComponent(uid)}${serviceDomain ? `&serviceDomain=${serviceDomain}` : ""}`,
        { credentials: "include", cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        balance?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        toast.error(t("admin_points_could_not_load_point_balance"));
        return;
      }
      const balanceBefore = Math.trunc(Number(json.balance) || 0);
      if (op === "debit" && balanceBefore < amt) {
        toast.error(
          t("admin_points_cannot_reclaim_more_point_than_member")
        );
        return;
      }
      target = {
        op,
        userId: uid,
        memberLabel: memberLabel.trim() || formatAdminShortId(uid),
        amount: amt,
        memo: memo.trim(),
        balanceBefore,
        // 확인 1회당 1개 생성 — 같은 확인에서 여러 번 눌러도 1건만 반영된다.
        idempotencyKey: `admin_point:${crypto.randomUUID()}`,
      };
    } finally {
      setBusy(false);
    }
    if (!target) return;

    // R2 — Point 지급·회수 = payout(L2): 확인 + 사유. 사유는 API(`reason`)로 보내 원장 설명·감사 기록에 남긴다.
    const after = target.op === "credit" ? target.balanceBefore + target.amount : target.balanceBefore - target.amount;
    const c = await confirmAdminAction({
      level: adminActionLevel(strictConfirm ? "communityPayout" : "payout"),
      ...(strictConfirm ? { retypeValue: target.memberLabel } : {}),
      ko,
      title:
        target.op === "credit"
          ? t("admin_points_credit_point", { memberLabel: target.memberLabel, amount: formatAdminNumber(target.amount) })
          : t("admin_points_reclaim_point_from", { memberLabel: target.memberLabel, amount: formatAdminNumber(target.amount) }),
      description: [
        t("admin_points_current_point"),
        formatFinanceAmount({ wallet: "POINT", amount: target.balanceBefore }),
        target.op === "credit" ? t("admin_points_credit") : t("admin_points_reward_log_reclaim"),
        `${target.op === "credit" ? "+" : "-"}${formatFinanceAmount({
          wallet: "POINT",
          amount: target.amount,
        })}`,
        target.op === "credit" ? t("admin_points_after_credit") : t("admin_points_after_reclaim"),
        formatFinanceAmount({ wallet: "POINT", amount: after }),
        "",
        t("admin_points_reason_shown_member_in_their_point"),
      ].join("\n"),
      reasonPlaceholder: t("admin_points_reason_shown_member"),
      confirmLabel:
        target.op === "credit" ? t("admin_points_credit_point_2") : t("admin_points_reclaim_point"),
      destructive: target.op === "debit",
    });
    if (!c.ok || !c.reason) return;
    await mutate(target, c.reason);
  };

  const mutate = async (confirm: ConfirmState, reason: string) => {
    if (busy || !moneyAllowed) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/points/adjust", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: confirm.op,
          userId: confirm.userId,
          amount: confirm.amount,
          reason,
          memo: confirm.memo,
          idempotencyKey: confirm.idempotencyKey,
          ...(serviceDomain ? { serviceDomain } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        amount?: number;
        balanceBefore?: number;
        balanceAfter?: number | null;
        ledgerId?: string | null;
        duplicate?: boolean;
        notified?: boolean;
      };
      if (!res.ok || !json.ok) {
        toast.error(
          json.error === "insufficient_balance"
            ? t("admin_points_cannot_reclaim_more_point_than_member")
            : adminErrorMessage({ json, status: res.status, fallbackKey: "admin_points_point_adjustment_failed" }, t)
        );
        return;
      }
      // P1 — 「완료」는 서버가 원장 행·처리 후 잔액을 돌려준 경우만. 같은 요청 재전송은 추가 반영 없음으로 표시.
      if (json.duplicate === true) {
        toast.info(
          t("admin_points_already_processed_nothing_applied", { ledgerId: formatAdminShortId(String(json.ledgerId ?? "")) })
        );
        onChanged?.();
        return;
      }
      if (!json.ledgerId || json.balanceAfter == null) {
        toast.error(
          t("admin_points_could_not_confirm_ledger_record_check")
        );
        onChanged?.();
        return;
      }
      const amt = formatAdminNumber(confirm.amount);
      const before = formatFinanceAmount({ wallet: "POINT", amount: Math.trunc(Number(json.balanceBefore) || 0) });
      const after = formatFinanceAmount({ wallet: "POINT", amount: Math.trunc(Number(json.balanceAfter)) });
      const done =
        confirm.op === "credit"
          ? t("admin_points_point_credited_ledger", { amt, ledgerId: formatAdminShortId(json.ledgerId), before, after })
          : t("admin_points_point_reclaimed_ledger", { amt, ledgerId: formatAdminShortId(json.ledgerId), before, after });
      // C15: 회원 알림 결과도 함께 (알림 실패는 지급 결과를 바꾸지 않는다)
      toast.success(`${done} ${t(json.notified === true ? "admin_points_member_notified" : "admin_points_member_notify_failed")}`);
      setAmount("");
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4"
      data-admin-point-adjust="1"
    >
      <h2 className="text-[16px] font-semibold text-sam-fg">
        {t("admin_points_point_credit_reclaim")}
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="text-sam-muted">{t("admin_points_member_id")}</span>
          <input
            className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            data-point-adjust-user-id="1"
          />
        </label>
        <label className="block text-sm">
          <span className="text-sam-muted">{t("admin_points_member_name_display")}</span>
          <input
            className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
            value={memberLabel}
            onChange={(e) => setMemberLabel(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="text-sam-muted">{t("admin_points_amount_point")}</span>
          <input
            className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-point-adjust-amount="1"
          />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="text-sam-muted">{t("admin_points_internal_memo_admins_only_hidden_from")}</span>
          <input
            className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <AdminGuardedButton
          guardPath={ADMIN_MONEY_ACTION_ROUTE}
          variant="primary"
          disabled={busy}
          onClick={() => void openConfirm("credit")}
          data-finance-cta="point-credit"
        >
          {t("admin_points_credit_point_2")}
        </AdminGuardedButton>
        <AdminGuardedButton
          guardPath={ADMIN_MONEY_ACTION_ROUTE}
          variant="secondary"
          disabled={busy}
          onClick={() => void openConfirm("debit")}
          data-finance-cta="point-reclaim"
        >
          {t("admin_points_reclaim_point")}
        </AdminGuardedButton>
      </div>
    </div>
  );
}
