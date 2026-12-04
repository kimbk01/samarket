import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { notificationCopyMeta } from "@/lib/notifications/notification-stored-copy";

/** B-21 — 받는 사람 알림 언어는 공용 로더 하나로 판정(user_settings 우선 · profiles 폴백). */
const loadUserLanguage = loadNotificationUserLanguage;

function nt(
  language: AppLanguageCode,
  key: Parameters<typeof notifySafeT>[1],
  vars?: Record<string, string | number>
): string {
  return notifySafeT(language, key, { vars });
}

export async function notifyUserPointChargeApproved(
  sb: SupabaseClient,
  opts: { userId: string; pointAmount: number; balanceAfter: number; requestId: string }
): Promise<void> {
  const userId = opts.userId.trim();
  if (!userId) return;
  const language = await loadUserLanguage(sb, userId);
  await appendUserNotification(sb, {
    user_id: userId,
    notification_type: "commerce",
    ref_id: opts.requestId,
    dedupe_key: `user_point_charge_ok:${opts.requestId}`,
    title: nt(language, "notify_user_point_charge_approved_title", { points: opts.pointAmount }),
    body: nt(language, "notify_user_point_charge_approved_body", {
      points: opts.pointAmount,
      balance: opts.balanceAfter,
    }),
    link_url: "/mypage/points",
    meta: {
      kind: "user_point_charge_approved",
      point_amount: opts.pointAmount,
      balance_after: opts.balanceAfter,
      request_id: opts.requestId,
    },
  });
}

export async function notifyUserPointChargeOnHold(
  sb: SupabaseClient,
  opts: { userId: string; requestId: string }
): Promise<void> {
  const userId = opts.userId.trim();
  if (!userId) return;
  const language = await loadUserLanguage(sb, userId);
  await appendUserNotification(sb, {
    user_id: userId,
    notification_type: "commerce",
    ref_id: opts.requestId,
    dedupe_key: `user_point_charge_hold:${opts.requestId}`,
    title: nt(language, "notify_user_point_charge_on_hold_title"),
    body: nt(language, "notify_user_point_charge_on_hold_body"),
    link_url: "/mypage/points",
    meta: {
      kind: "user_point_charge_on_hold",
      request_id: opts.requestId,
    },
  });
}

export async function notifyUserPointChargeRejected(
  sb: SupabaseClient,
  opts: { userId: string; requestId: string; reason?: string | null }
): Promise<void> {
  const userId = opts.userId.trim();
  if (!userId) return;
  const language = await loadUserLanguage(sb, userId);
  const reason = String(opts.reason ?? "").trim().slice(0, 300);
  await appendUserNotification(sb, {
    user_id: userId,
    notification_type: "commerce",
    ref_id: opts.requestId,
    dedupe_key: `user_point_charge_reject:${opts.requestId}`,
    title: nt(language, "notify_user_point_charge_rejected_title"),
    body: reason
      ? nt(language, "notify_user_point_charge_rejected_reason_body", { reason })
      : nt(language, "notify_user_point_charge_rejected_body"),
    link_url: "/mypage/points",
    meta: {
      kind: "user_point_charge_rejected",
      request_id: opts.requestId,
      ...(reason ? { reason } : {}),
    },
  });
}

/**
 * 관리자 수동 포인트 지급·회수 (정보 공유 4단계 C15) — 처리기 `adjustAdminUserPoints`(lib/admin/points/admin-user-points-adjust.ts) 가 원장 기록 성공 뒤 부른다.
 * 사유 = 원장 설명(회원에게 보이는 공개 사유). 내부 메모는 보내지 않는다. 같은 원장 행은 한 번만(dedupe = ledger id).
 * 화면은 meta 문구 키로 보는 사람 언어로 다시 그린다(`notificationCopyMeta`).
 */
export async function notifyUserPointAdminAdjusted(
  sb: SupabaseClient,
  opts: { userId: string; op: "credit" | "debit"; amount: number; reason: string; balanceAfter: number | null; ledgerId: string }
): Promise<boolean> {
  const userId = opts.userId.trim();
  const ledgerId = opts.ledgerId.trim();
  if (!userId || !ledgerId) return false;
  const language = await loadUserLanguage(sb, userId);
  const kind = opts.op === "credit" ? "user_point_admin_credit" : "user_point_admin_debit";
  const titleKey = opts.op === "credit" ? "notify_user_point_admin_credit_title" : "notify_user_point_admin_debit_title";
  const reason = opts.reason.trim().slice(0, 300);
  const hasBalance = typeof opts.balanceAfter === "number" && Number.isFinite(opts.balanceAfter);
  const messageKey = hasBalance ? "notify_user_point_admin_adjusted_body" : "notify_user_point_admin_adjusted_reason_body";
  const vars = { points: opts.amount, reason, ...(hasBalance ? { balance: opts.balanceAfter as number } : {}) };
  // 반환 = 알림 행이 실제로 들어갔는지(appendUserNotification 결과) — 호출처가 `notified` 를 정확히 보고한다
  return appendUserNotification(sb, {
    user_id: userId,
    notification_type: "commerce",
    ref_id: ledgerId,
    dedupe_key: `user_point_admin:${ledgerId}`,
    title: nt(language, titleKey, vars),
    body: nt(language, messageKey, vars),
    link_url: "/mypage/points",
    meta: {
      kind,
      point_amount: opts.amount,
      ...(hasBalance ? { balance_after: opts.balanceAfter } : {}),
      ledger_id: ledgerId,
      ...notificationCopyMeta({ titleKey, messageKey, vars }),
    },
  });
}
