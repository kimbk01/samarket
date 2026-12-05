/**
 * Admin 입점·운영·판매 결정 — 사장님 알림 (서버 전용, DEF-17 / DEF-67).
 * 전이표는 admin-store-decision-rules.ts (클라이언트 안전). 쓰기 권위: PATCH /api/admin/stores/[id].
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { MessageKey } from "@/lib/i18n/messages";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { OwnerRoutes } from "@/lib/business/owner-routes";

export {
  ADMIN_STORE_ACTIONS_REQUIRING_REASON,
  ADMIN_STORE_REASON_MIN_LENGTH,
  allowedStoreApprovalActions,
  isAdminStoreTransitionAllowed,
  type AdminStoreApprovalAction,
} from "@/lib/admin-business/admin-store-decision-rules";

type DecisionKey =
  | "under_review"
  | "approved"
  | "rejected"
  | "revision_requested"
  | "suspended"
  | "resumed"
  | "sales_approved"
  | "sales_rejected"
  | "sales_suspended"
  // DIPICK Partner P4 (2026-12-05) — Partner 멤버십 결정도 같은 경로·같은 kind(admin_store_decision)로 알린다
  | "partner_approved"
  | "partner_rejected"
  | "partner_ended"
  | "partner_expired";

const DECISION_BY_ACTION: Partial<Record<string, DecisionKey>> = {
  // 매장 신청 v2 (2026-11-10) — 심사 시작도 사장님에게 알린다 (진행 막대 ③ 심사).
  start_review: "under_review",
  mark_under_review: "under_review",
  approve_store: "approved",
  reject_store: "rejected",
  request_revision: "revision_requested",
  // ACC-04 — 재심사 열기도 사장님에게는 「보완 요청」(사유 = 보완할 내용)으로 안내한다.
  reopen_application: "revision_requested",
  suspend_store: "suspended",
  resume_store: "resumed",
  approve_sales: "sales_approved",
  reject_sales: "sales_rejected",
  suspend_sales: "sales_suspended",
  partner_membership_approve: "partner_approved",
  partner_membership_reject: "partner_rejected",
  partner_membership_end: "partner_ended",
  partner_membership_expire: "partner_expired",
};

/** 결정 직후 사장님 알림 — 실패해도 결정 자체는 유지(로그만). */
export async function safeNotifyOwnerStoreDecision(
  sb: SupabaseClient,
  input: {
    action: string;
    storeId: string;
    ownerUserId: string | null | undefined;
    storeName: string | null | undefined;
    reason: string | null;
    adminActorId: string | null;
    /**
     * P4 — 매장 행을 바꾸지 않는 결정(Partner 멤버십)은 `stores.updated_at` 이 그대로라 다음 결정 알림이
     * 중복으로 버려진다 → 결정 단위 값(멤버십 id)을 키에 쓴다. 없으면 기존처럼 매장 updated_at.
     */
    dedupeStamp?: string;
    /** 없으면 사장님 매장 허브 */
    linkUrl?: string;
    /** 문구 변수 추가 (예: {days}) */
    extraVars?: Record<string, string>;
    extraMeta?: Record<string, unknown>;
  }
): Promise<boolean> {
  const decision = DECISION_BY_ACTION[input.action];
  const ownerUserId = String(input.ownerUserId ?? "").trim();
  if (!decision || !ownerUserId) return false;
  // B-09: 결정 직후 매장 updated_at 으로 결정적 키 — 같은 결정 재시도는 1건만.
  let decisionStamp = String(input.dedupeStamp ?? "").trim();
  if (!decisionStamp) {
    const { data: storeStamp } = await sb
      .from("stores")
      .select("updated_at")
      .eq("id", input.storeId)
      .maybeSingle();
    decisionStamp = String((storeStamp as { updated_at?: unknown } | null)?.updated_at ?? "").trim();
  }
  try {
    const language = await loadNotificationUserLanguage(sb, ownerUserId);
    const store = String(input.storeName ?? "").trim() || "-";
    const reason = String(input.reason ?? "").trim() || "-";
    const vars = { ...(input.extraVars ?? {}), store, reason };
    return await appendUserNotification(sb, {
      user_id: ownerUserId,
      notification_type: "system",
      push_kind: "notice",
      domain: "store",
      ref_id: input.storeId,
      title: notifySafeT(language, `notify_store_decision_${decision}_title` as MessageKey),
      body: notifySafeT(language, `notify_store_decision_${decision}_body` as MessageKey, { vars }),
      link_url: input.linkUrl ?? OwnerRoutes.hub(input.storeId),
      dedupe_key: `admin_store_decision:${input.storeId}:${input.action}:${decisionStamp}`,
      meta: {
        kind: "admin_store_decision",
        action: input.action,
        store_id: input.storeId,
        reason: input.reason,
        admin_actor_id: input.adminActorId,
        ...(input.extraMeta ?? {}),
      },
    });
  } catch (err) {
    console.error("[safeNotifyOwnerStoreDecision]", input.storeId, input.action, err);
    return false;
  }
}
