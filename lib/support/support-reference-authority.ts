import type { SupabaseClient } from "@supabase/supabase-js";
import type { SupportContext } from "@/lib/support/support-context";
import { getCachedStoreIfOwner } from "@/lib/stores/owner-store-ownership-cache";
import {
  BUSINESS_CASH_CHARGE_REQUESTS_TABLE,
} from "@/lib/stores/advertising/canonical-business-cash-contract";
import { DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import { PLATFORM_POPUP_OWNER_REQUEST_TABLE } from "@/lib/platform-popup/owner-request-loader";
import { COIN_WITHDRAWAL_REQUESTS_TABLE } from "@/lib/currency/coin-withdrawal-writer";

export type ReferenceAuthorityResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Support reference_type inventory (CUT 3B + CUT D extension).
 *
 * TYPE                         | VALIDATOR / AUTHORITY                         | STATUS
 * ---------------------------- | --------------------------------------------- | -----------
 * GIFT_INSTANCE                | gift_certificate_instances.current_owner      | ACTIVE
 * STORE_ORDER                  | store_orders.buyer_user_id                    | ACTIVE
 * STORE_PRODUCT                | store_products + owner store gate             | ACTIVE
 * AD_CAMPAIGN                  | store_*_ad_campaigns + owner store gate       | ACTIVE
 * DELIVERY_AD_CAMPAIGN         | alias of AD_CAMPAIGN                          | ACTIVE
 * STORE_SETTLEMENT             | store_settlements + OWNER + store gate        | ACTIVE
 * FEED_AD_REQUEST              | feed_ad_requests.user_id (MEMBER)             | ACTIVE (CUT D)
 * PLATFORM_POPUP_OWNER_REQUEST | platform_popup_owner_requests + store gate    | ACTIVE (CUT D)
 * POINT_CHARGE_REQUEST         | point_charge_requests.user_id (MEMBER)        | ACTIVE (CUT D)
 * BUSINESS_CASH_CHARGE_REQUEST | business_cash_charge_requests + store gate    | ACTIVE (CUT D)
 * PARTNER_MEMBERSHIP           | delivery_ad_partner_memberships + store gate  | ACTIVE (CUT D)
 * COIN_WITHDRAWAL_REQUEST      | coin_withdrawal_requests + store gate         | ACTIVE (F-06)
 * POINT_PROMOTION_ORDER        | point_promotion_orders.user_id (MEMBER)       | ACTIVE (Boost)
 * COMMUNITY_POST               | community_posts: own post or public (MEMBER)  | ACTIVE (Community C-23)
 * COMMUNITY_COMMENT            | community_comments: own or public (MEMBER)    | ACTIVE (Community C-23)
 * COMMUNITY_REPORT             | community_reports.user_id = reporter (MEMBER) | ACTIVE (Community C-23)
 * COMMUNITY_SANCTION           | sanctions.user_id + scope=community (MEMBER)  | ACTIVE (Community appeal)
 * TRADE_POST                   | posts: own listing or visible (MEMBER)        | ACTIVE (Trade Admin D-29)
 * TRADE_CHAT_ROOM              | chat_rooms item_trade: buyer/seller (MEMBER)  | ACTIVE (Trade Admin D-29)
 * TRADE_SANCTION               | sanctions.user_id + scope=trade (MEMBER)      | ACTIVE (Trade appeal D-28)
 * ACCOUNT_MODERATION           | user_moderation_events.user_id (MEMBER)       | ACTIVE (Admin audit S5 G7)
 * MOIM_SANCTION                | moim_sanctions: member/host = self, moim = host (MEMBER) | ACTIVE (Admin audit S5 G7)
 *
 * Any other / unknown type → DENY (fail-closed). No default pass-through.
 * Support does NOT mutate Ads / Finance / Partner — references are read pointers only.
 */
export const SUPPORT_REFERENCE_TYPES = [
  "GIFT_INSTANCE",
  "STORE_ORDER",
  "STORE_PRODUCT",
  "AD_CAMPAIGN",
  "DELIVERY_AD_CAMPAIGN",
  "STORE_SETTLEMENT",
  "FEED_AD_REQUEST",
  "PLATFORM_POPUP_OWNER_REQUEST",
  "POINT_CHARGE_REQUEST",
  "BUSINESS_CASH_CHARGE_REQUEST",
  "PARTNER_MEMBERSHIP",
  "COIN_WITHDRAWAL_REQUEST",
  "POINT_PROMOTION_ORDER",
  "COMMUNITY_POST",
  "COMMUNITY_COMMENT",
  "COMMUNITY_REPORT",
  "COMMUNITY_SANCTION",
  "TRADE_POST",
  "TRADE_CHAT_ROOM",
  "TRADE_SANCTION",
  // 어드민 감사 5단계 G7 — 계정 정지·모임 제재 이의제기 참조 (support_cases.reference_type 은 text · CHECK 없음, 운영 12-03 확인)
  "ACCOUNT_MODERATION",
  "MOIM_SANCTION",
] as const;

export type SupportReferenceType = (typeof SUPPORT_REFERENCE_TYPES)[number];

const ACTIVE_REFERENCE_TYPES = new Set<string>(SUPPORT_REFERENCE_TYPES);

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}

async function assertOwnerStoreCampaign(
  sb: SupabaseClient,
  input: { userId: string; storeId: string; referenceId: string }
): Promise<ReferenceAuthorityResult> {
  const storeId = input.storeId.trim();
  if (!storeId) return { ok: false, error: "missing_store_id" };
  const gate = await getCachedStoreIfOwner(sb, input.userId, storeId);
  if (!gate.ok) return { ok: false, error: "store_forbidden" };

  const { data: sponsored } = await sb
    .from("store_paid_ad_campaigns")
    .select("id, store_id")
    .eq("id", input.referenceId)
    .maybeSingle();
  if (sponsored && String(sponsored.store_id) === storeId) return { ok: true };

  const { data: banner } = await sb
    .from("store_banner_ad_campaigns")
    .select("id, store_id")
    .eq("id", input.referenceId)
    .maybeSingle();
  if (banner && String(banner.store_id) === storeId) return { ok: true };

  return { ok: false, error: "reference_forbidden" };
}

async function assertOwnerStoreScopedRow(
  sb: SupabaseClient,
  input: {
    userId: string;
    storeId: string;
    table: string;
    referenceId: string;
  }
): Promise<ReferenceAuthorityResult> {
  const storeId = input.storeId.trim();
  if (!storeId) return { ok: false, error: "missing_store_id" };
  const gate = await getCachedStoreIfOwner(sb, input.userId, storeId);
  if (!gate.ok) return { ok: false, error: "store_forbidden" };
  const { data } = await sb
    .from(input.table)
    .select("id, store_id")
    .eq("id", input.referenceId)
    .maybeSingle();
  if (!data || String((data as { store_id?: string }).store_id) !== storeId) {
    return { ok: false, error: "reference_forbidden" };
  }
  return { ok: true };
}

/**
 * Server-side reference entity authority — client reference ids are never trusted alone.
 * Fail-closed: unknown / unimplemented types are DENY.
 */
export async function assertSupportReferenceAuthority(
  sb: SupabaseClient,
  input: {
    userId: string;
    audience: "MEMBER" | "OWNER";
    storeId?: string;
    referenceType?: string;
    referenceId?: string;
  }
): Promise<ReferenceAuthorityResult> {
  const referenceType = (input.referenceType ?? "").trim();
  const referenceId = (input.referenceId ?? "").trim();
  if (!referenceType && !referenceId) return { ok: true };
  if (!referenceType || !referenceId) {
    return { ok: false, error: "reference_incomplete" };
  }

  if (!ACTIVE_REFERENCE_TYPES.has(referenceType)) {
    return { ok: false, error: "reference_type_not_allowed" };
  }

  if (!isUuid(referenceId)) {
    return { ok: false, error: "invalid_reference_id" };
  }

  switch (referenceType as SupportReferenceType) {
    case "GIFT_INSTANCE": {
      const { data } = await sb
        .from("gift_certificate_instances")
        .select("id, current_owner_user_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String(data.current_owner_user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "STORE_ORDER": {
      const { data } = await sb
        .from("store_orders")
        .select("id, buyer_user_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String(data.buyer_user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "STORE_PRODUCT": {
      const storeId = (input.storeId ?? "").trim();
      if (!storeId) return { ok: false, error: "missing_store_id" };
      const gate = await getCachedStoreIfOwner(sb, input.userId, storeId);
      if (!gate.ok) return { ok: false, error: "store_forbidden" };
      const { data } = await sb
        .from("store_products")
        .select("id, store_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String(data.store_id) !== storeId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "AD_CAMPAIGN":
    case "DELIVERY_AD_CAMPAIGN":
      return assertOwnerStoreCampaign(sb, {
        userId: input.userId,
        storeId: input.storeId ?? "",
        referenceId,
      });
    case "STORE_SETTLEMENT": {
      if (input.audience !== "OWNER") {
        return { ok: false, error: "reference_forbidden" };
      }
      return assertOwnerStoreScopedRow(sb, {
        userId: input.userId,
        storeId: input.storeId ?? "",
        table: "store_settlements",
        referenceId,
      });
    }
    case "FEED_AD_REQUEST": {
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("feed_ad_requests")
        .select("id, user_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String(data.user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "PLATFORM_POPUP_OWNER_REQUEST": {
      if (input.audience !== "OWNER") {
        return { ok: false, error: "reference_forbidden" };
      }
      return assertOwnerStoreScopedRow(sb, {
        userId: input.userId,
        storeId: input.storeId ?? "",
        table: PLATFORM_POPUP_OWNER_REQUEST_TABLE,
        referenceId,
      });
    }
    case "POINT_CHARGE_REQUEST": {
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("point_charge_requests")
        .select("id, user_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String(data.user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "BUSINESS_CASH_CHARGE_REQUEST": {
      if (input.audience !== "OWNER") {
        return { ok: false, error: "reference_forbidden" };
      }
      return assertOwnerStoreScopedRow(sb, {
        userId: input.userId,
        storeId: input.storeId ?? "",
        table: BUSINESS_CASH_CHARGE_REQUESTS_TABLE,
        referenceId,
      });
    }
    case "PARTNER_MEMBERSHIP": {
      if (input.audience !== "OWNER") {
        return { ok: false, error: "reference_forbidden" };
      }
      return assertOwnerStoreScopedRow(sb, {
        userId: input.userId,
        storeId: input.storeId ?? "",
        table: DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE,
        referenceId,
      });
    }
    case "COIN_WITHDRAWAL_REQUEST": {
      if (input.audience !== "OWNER") {
        return { ok: false, error: "reference_forbidden" };
      }
      // Pointer only — resolve owning store from row; never trust client finance fields.
      return assertOwnerStoreScopedRow(sb, {
        userId: input.userId,
        storeId: input.storeId ?? "",
        table: COIN_WITHDRAWAL_REQUESTS_TABLE,
        referenceId,
      });
    }
    case "POINT_PROMOTION_ORDER": {
      // Community/Trade Boost order — Member Point purchase. Pointer only.
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("point_promotion_orders")
        .select("id, user_id, domain")
        .eq("id", referenceId)
        .in("domain", ["trade", "community"])
        .maybeSingle();
      if (!data || String(data.user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "COMMUNITY_POST":
    case "COMMUNITY_COMMENT": {
      // 본인 글·댓글(이의신청) 또는 공개 중인 글·댓글(신고 문의)만. 숨김·삭제된 남의 글은 거부.
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const table = referenceType === "COMMUNITY_POST" ? "community_posts" : "community_comments";
      const { data } = await sb
        .from(table)
        .select("id, user_id, status")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data) return { ok: false, error: "reference_forbidden" };
      const row = data as { user_id?: string | null; status?: string | null };
      if (String(row.user_id ?? "") === input.userId || row.status === "active") return { ok: true };
      return { ok: false, error: "reference_forbidden" };
    }
    case "COMMUNITY_REPORT": {
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("community_reports")
        .select("id, user_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String((data as { user_id?: string }).user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "COMMUNITY_SANCTION": {
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("sanctions")
        .select("id, user_id, scope")
        .eq("id", referenceId)
        .eq("scope", "community")
        .maybeSingle();
      if (!data || String((data as { user_id?: string }).user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "TRADE_POST": {
      // 본인 거래글(이의신청·문의) 또는 앱에 보이는 거래글(신고·거래 문의). 숨김·삭제된 남의 글은 거부.
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("posts")
        .select("id, user_id, status")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data) return { ok: false, error: "reference_forbidden" };
      const row = data as { user_id?: string | null; status?: string | null };
      if (String(row.user_id ?? "") === input.userId || (row.status && row.status !== "hidden")) return { ok: true };
      return { ok: false, error: "reference_forbidden" };
    }
    case "TRADE_CHAT_ROOM": {
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("chat_rooms")
        .select("id, buyer_id, seller_id, room_type")
        .eq("id", referenceId)
        .eq("room_type", "item_trade")
        .maybeSingle();
      const row = (data ?? null) as { buyer_id?: string | null; seller_id?: string | null } | null;
      if (!row || (String(row.buyer_id ?? "") !== input.userId && String(row.seller_id ?? "") !== input.userId)) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "TRADE_SANCTION": {
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("sanctions")
        .select("id, user_id, scope")
        .eq("id", referenceId)
        .eq("scope", "trade")
        .maybeSingle();
      if (!data || String((data as { user_id?: string }).user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "ACCOUNT_MODERATION": {
      // 계정 조치 기록(정지·차단 등) — 본인 기록만
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("user_moderation_events")
        .select("id, user_id")
        .eq("id", referenceId)
        .maybeSingle();
      if (!data || String((data as { user_id?: string }).user_id) !== input.userId) {
        return { ok: false, error: "reference_forbidden" };
      }
      return { ok: true };
    }
    case "MOIM_SANCTION": {
      // 모임 제재 — 회원·모임장 대상이면 그 회원 본인, 모임 대상이면 그 모임의 모임장
      if (input.audience !== "MEMBER") {
        return { ok: false, error: "reference_forbidden" };
      }
      const { data } = await sb
        .from("moim_sanctions")
        .select("id, moim_id, target_kind, target_id")
        .eq("id", referenceId)
        .maybeSingle();
      const row = (data ?? null) as { moim_id?: string | null; target_kind?: string | null; target_id?: string | null } | null;
      if (!row) return { ok: false, error: "reference_forbidden" };
      if (row.target_kind === "member" || row.target_kind === "host") {
        return String(row.target_id ?? "") === input.userId ? { ok: true } : { ok: false, error: "reference_forbidden" };
      }
      if (row.target_kind === "moim" && row.moim_id) {
        const { data: moim } = await sb.from("moims").select("id, host_user_id").eq("id", row.moim_id).maybeSingle();
        if (moim && String((moim as { host_user_id?: string | null }).host_user_id ?? "") === input.userId) return { ok: true };
      }
      return { ok: false, error: "reference_forbidden" };
    }
    default:
      // Exhaustiveness fail-closed — never pass through.
      return { ok: false, error: "reference_type_not_allowed" };
  }
}

export function normalizeSupportContextForCase(context: SupportContext): {
  audience: "MEMBER" | "OWNER";
  /** Raw category candidate — empty string if missing (never invent OTHER). */
  category: string;
  sourceSurface: string;
  referenceType?: string;
  referenceId?: string;
  ownerStoreId?: string;
} {
  const audience = context.audience === "OWNER" ? "OWNER" : "MEMBER";
  const ownerStoreId =
    audience === "OWNER" ? (context.storeId?.trim() || undefined) : undefined;
  return {
    audience,
    category: typeof context.category === "string" ? context.category.trim() : "",
    sourceSurface: context.sourceSurface.trim() || "unknown",
    referenceType: context.referenceType?.trim() || undefined,
    referenceId: context.referenceId?.trim() || undefined,
    ownerStoreId,
  };
}
