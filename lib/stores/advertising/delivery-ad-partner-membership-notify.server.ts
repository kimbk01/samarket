/**
 * Partner 멤버십 결정 → 사장님 알림 (서버 전용 · DIPICK Partner P4 · 2026-12-05).
 * 입점 결정과 같은 경로(`safeNotifyOwnerStoreDecision`, kind `admin_store_decision`) — 새 알림 종류·DB 변경 없음.
 * 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md P4
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeNotifyOwnerStoreDecision } from "@/lib/admin-business/admin-store-decision";
import {
  DELIVERY_AD_COMMERCIAL_OVERRIDE_AUDIT_TABLE,
  DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE,
  DELIVERY_AD_PARTNER_PERIOD_DAYS_DEFAULT,
} from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import { DELIVERY_AD_OWNER_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";

export type PartnerMembershipNoticeAction =
  | "partner_membership_approve"
  | "partner_membership_reject"
  | "partner_membership_end"
  | "partner_membership_expire";

/** DB 만료 함수가 남기는 감사 사유 (`delivery_ad_partner_membership_expire_due_internal`) */
export const PARTNER_PERIOD_EXPIRED_AUDIT_REASON = "system_partner_period_expired" as const;
/**
 * 만료 알림은 최근 6시간 안의 감사 행만 본다 (D7 · 2026-12-06) — 30분 창은 cron 이 30분 넘게 멈추면 알림이 영구 누락됐다.
 * 이미 보낸 알림은 dedupe 조회로 매장·언어 조회 전에 건너뛰고, cron 은 만료가 생긴 실행에서만 부른다(D10) —
 * (48시간 창 + 매 실행 호출은 만료 1건마다 5분마다 매장·언어·알림 조회가 이틀 동안 반복돼 요청 예산에 맞지 않았다.)
 */
export const PARTNER_EXPIRED_NOTICE_LOOKBACK_MS = 6 * 60 * 60 * 1000;

/** D8 — 이 상태의 멤버십이 매장에 있으면 「다시 신청해 주세요」 만료 알림을 보내지 않는다 (ACTIVE 는 기간이 남은 것만) */
const PARTNER_REAPPLIED_STATUSES = ["PENDING_REVIEW", "ACTIVE"] as const;

/** `safeNotifyOwnerStoreDecision` 과 같은 중복 방지 키 (`admin_store_decision:<storeId>:<action>:<membershipId>`) */
export function partnerMembershipNoticeDedupeKey(
  storeId: string,
  action: PartnerMembershipNoticeAction,
  membershipId: string
): string {
  return `admin_store_decision:${storeId}:${action}:${membershipId}`;
}

const partnerLink = (storeId: string) =>
  `${DELIVERY_AD_OWNER_ROUTES.partner}?storeId=${encodeURIComponent(storeId)}`;

/** 결정 1건 알림 — 매장 주인·이름 1회 읽기. 실패해도 결정은 유지(false). */
export async function notifyPartnerMembershipDecision(
  sb: SupabaseClient,
  input: {
    action: PartnerMembershipNoticeAction;
    membershipId: string;
    storeId: string;
    reason: string | null;
    adminActorId: string | null;
  }
): Promise<boolean> {
  try {
    const { data: store } = await sb
      .from("stores")
      .select("owner_user_id, store_name")
      .eq("id", input.storeId)
      .maybeSingle();
    const s = store as { owner_user_id?: unknown; store_name?: unknown } | null;
    return await safeNotifyOwnerStoreDecision(sb, {
      action: input.action,
      storeId: input.storeId,
      ownerUserId: s?.owner_user_id ? String(s.owner_user_id) : null,
      storeName: s?.store_name ? String(s.store_name) : null,
      reason: input.reason,
      adminActorId: input.adminActorId,
      dedupeStamp: input.membershipId,
      linkUrl: partnerLink(input.storeId),
      extraVars: { days: String(DELIVERY_AD_PARTNER_PERIOD_DAYS_DEFAULT) },
      extraMeta: { membership_id: input.membershipId },
    });
  } catch (err) {
    console.error("[notifyPartnerMembershipDecision]", input.membershipId, input.action, err);
    return false;
  }
}

/**
 * 기간 만료 종료 알림 — DB 만료 함수는 개수만 돌려주므로(cron·사장님 가입 함수 안 두 곳) 감사 행으로 대상을 찾는다.
 * 감사 행 0건이면 조회 1회로 끝난다.
 */
export async function notifyExpiredPartnerMemberships(
  sb: SupabaseClient,
  input: { sinceIso: string }
): Promise<{ ok: true; notified: number } | { ok: false; error: string }> {
  const { data: audits, error } = await sb
    .from(DELIVERY_AD_COMMERCIAL_OVERRIDE_AUDIT_TABLE)
    .select("entity_id")
    .eq("entity_type", "partner_membership")
    .eq("reason", PARTNER_PERIOD_EXPIRED_AUDIT_REASON)
    .gte("created_at", input.sinceIso)
    .limit(500);
  if (error) return { ok: false, error: "audit_read_failed" };
  const ids = [
    ...new Set(
      ((audits ?? []) as Array<{ entity_id?: unknown }>)
        .map((r) => String(r.entity_id ?? "").trim())
        .filter(Boolean)
    ),
  ];
  if (ids.length === 0) return { ok: true, notified: 0 };

  const { data: rows, error: mErr } = await sb
    .from(DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE)
    .select("id, store_id")
    .in("id", ids);
  if (mErr) return { ok: false, error: "membership_read_failed" };

  const targets = ((rows ?? []) as Array<{ id?: unknown; store_id?: unknown }>)
    .map((r) => ({ membershipId: String(r.id ?? "").trim(), storeId: String(r.store_id ?? "").trim() }))
    .filter((r) => r.membershipId && r.storeId)
    .map((r) => ({ ...r, key: partnerMembershipNoticeDedupeKey(r.storeId, "partner_membership_expire", r.membershipId) }));
  if (targets.length === 0) return { ok: true, notified: 0 };

  // 이미 알린 멤버십은 매장·언어 조회 전에 건너뛴다 — 알림은 감사 행 뒤에 생기므로 같은 창(created_at) 안에서 찾는다.
  const { data: sent, error: sErr } = await sb
    .from("notification_events")
    .select("dedupe_key")
    .in(
      "dedupe_key",
      targets.map((t) => t.key)
    )
    .gte("created_at", input.sinceIso);
  if (sErr) return { ok: false, error: "notice_read_failed" };
  const sentKeys = new Set(
    ((sent ?? []) as Array<{ dedupe_key?: unknown }>).map((r) => String(r.dedupe_key ?? ""))
  );

  const unsent = targets.filter((t) => !sentKeys.has(t.key));
  if (unsent.length === 0) return { ok: true, notified: 0 };

  // D8 — 그 사이 다시 가입 신청(가입 대기)했거나 이용 중인 매장은 건너뛴다. 대상 매장 전체를 1회 조회.
  const storeIds = [...new Set(unsent.map((t) => t.storeId))];
  const { data: openRows, error: oErr } = await sb
    .from(DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE)
    .select("store_id, status, period_end")
    .in("store_id", storeIds)
    .in("status", [...PARTNER_REAPPLIED_STATUSES]);
  if (oErr) return { ok: false, error: "open_membership_read_failed" };
  const nowMs = Date.now();
  const reappliedStores = new Set(
    ((openRows ?? []) as Array<{ store_id?: unknown; status?: unknown; period_end?: unknown }>)
      .filter((r) => {
        if (r.status === "PENDING_REVIEW") return true;
        if (r.status !== "ACTIVE") return false;
        const end = r.period_end == null ? NaN : Date.parse(String(r.period_end));
        return !Number.isFinite(end) || end > nowMs;
      })
      .map((r) => String(r.store_id ?? ""))
  );

  let notified = 0;
  for (const { membershipId, storeId } of unsent) {
    if (reappliedStores.has(storeId)) continue;
    const ok = await notifyPartnerMembershipDecision(sb, {
      action: "partner_membership_expire",
      membershipId,
      storeId,
      reason: null,
      adminActorId: null,
    });
    if (ok) notified += 1;
  }
  return { ok: true, notified };
}
