/**
 * R5 Store Relationship SSOT — 1 account = 1 store.
 * Canonical ownership authority: public.stores.owner_user_id
 * (+ partial unique index stores_one_owner_one_store_uidx).
 *
 * Do not invent a second owner column, profile.store_id, or staff table.
 */

import { translate } from "@/lib/i18n/messages";

export const MEMBER_STORE_OWNER_COLUMN = "owner_user_id" as const;
export const MEMBER_STORE_ONE_OWNER_UNIQUE_INDEX = "stores_one_owner_one_store_uidx" as const;

/** Operator-facing R5 operation matrix (not every DB UPDATE is product-supported). */
export type MemberStoreRelationOpSupport =
  | "SUPPORTED"
  | "NOT_SUPPORTED"
  | "DEFERRED"
  | "FORBIDDEN"
  | "NOT_AUTHORIZED";

export const MEMBER_STORE_RELATION_OPERATION_MATRIX = {
  CREATE_RELATION: "SUPPORTED",
  ATTACH_OWNERLESS_STORE: "FORBIDDEN",
  APPROVE_PENDING_RELATION: "SUPPORTED",
  DETACH_RELATION: "NOT_AUTHORIZED",
  TRANSFER_STORE_OWNER: "NOT_AUTHORIZED",
  REPLACE_MEMBER_STORE: "NOT_AUTHORIZED",
  REMOVE_STORE_OWNERSHIP: "NOT_AUTHORIZED",
} as const satisfies Record<string, MemberStoreRelationOpSupport>;

export type MemberStoreRelationOpId = keyof typeof MEMBER_STORE_RELATION_OPERATION_MATRIX;

export type CanonicalMemberStoreRef = {
  id: string;
  name: string;
  slug?: string | null;
  approvalStatus?: string | null;
  isVisible?: boolean | null;
  connectedAt?: string | null;
};

/** Normalize heterogeneous admin store row shapes → canonical primary (1:1). */
export function resolveCanonicalMemberStore(
  stores: ReadonlyArray<{
    id?: string | null;
    store_name?: string | null;
    name?: string | null;
    slug?: string | null;
    approval_status?: string | null;
    approvalStatus?: string | null;
    is_visible?: boolean | null;
    isVisible?: boolean | null;
    created_at?: string | null;
    connectedAt?: string | null;
  }>,
): CanonicalMemberStoreRef | null {
  for (const row of stores) {
    const id = String(row.id ?? "").trim();
    if (!id) continue;
    const name = String(row.store_name ?? row.name ?? "").trim() || translate("ko", "admin_s7sb_store_rel_fallback_name", { id: id.slice(0, 8) });
    return {
      id,
      name,
      slug: row.slug ?? null,
      approvalStatus: row.approval_status ?? row.approvalStatus ?? null,
      isVisible: row.is_visible ?? row.isVisible ?? null,
      connectedAt: row.created_at ?? row.connectedAt ?? null,
    };
  }
  return null;
}

/** Data anomaly flag — DB unique forbids >1, but read path must stay fail-closed. */
export function memberStoreRelationAnomalyCount(
  stores: ReadonlyArray<{ id?: string | null }>,
): number {
  let n = 0;
  for (const row of stores) {
    if (String(row.id ?? "").trim()) n += 1;
  }
  return n;
}

export function memberStoreApprovalStatusLabelKo(status: string | null | undefined): string {
  const s = String(status ?? "").trim().toLowerCase();
  switch (s) {
    case "pending":
      return translate("ko", "admin_s7sb_store_rel_status_pending");
    case "under_review":
      return translate("ko", "admin_s7sb_store_rel_status_under_review");
    case "revision_requested":
      return translate("ko", "admin_s7sb_store_rel_status_revision_requested");
    case "approved":
      return translate("ko", "admin_s7sb_store_rel_status_approved");
    case "rejected":
      return translate("ko", "admin_s7sb_store_rel_status_rejected");
    case "suspended":
      return translate("ko", "admin_s7sb_store_rel_status_suspended");
    default:
      return s ? status!.trim() : "—";
  }
}

/** 한국어 값 — 카탈로그 ko 값을 읽을 때 꺼낸다(getter: 어드민 문구 묶음 등록 뒤에 읽힘). */
export const MEMBER_STORE_RELATION_COPY = {
  get manage_cta() {
    return translate("ko", "admin_member_copy_store_relation_manage");
  },
  get dialog_title() {
    return translate("ko", "admin_member_copy_store_relation_title");
  },
  get dialog_description() {
    return translate("ko", "admin_s7sb_store_rel_dialog_description");
  },
  get none_title() {
    return translate("ko", "admin_s7sb_store_rel_none_title");
  },
  get none_body() {
    return translate("ko", "admin_s7sb_store_rel_none_body");
  },
  get current_store() {
    return translate("ko", "admin_s7sb_store_rel_current_store");
  },
  get store_name() {
    return translate("ko", "admin_s7sb_store_rel_store_name");
  },
  get store_id() {
    return translate("ko", "admin_s7sb_store_rel_store_id");
  },
  get store_status_label() {
    return translate("ko", "admin_s7sb_store_rel_store_status_label");
  },
  get relationship() {
    return translate("ko", "admin_member_copy_store_relation_title");
  },
  get relationship_operator() {
    return translate("ko", "admin_member_copy_store_operator");
  },
  get view_store() {
    return translate("ko", "admin_s7sb_store_rel_view_store");
  },
  get cannot_attach() {
    return translate("ko", "admin_s7sb_store_rel_cannot_attach");
  },
  get cannot_attach_body() {
    return translate("ko", "admin_s7sb_store_rel_cannot_attach_body");
  },
  get already_owns() {
    return translate("ko", "admin_s7sb_store_rel_already_owns");
  },
  get already_owns_body() {
    return translate("ko", "admin_s7sb_store_rel_already_owns_body");
  },
  get transfer_forbidden() {
    return translate("ko", "admin_s7sb_store_rel_transfer_forbidden");
  },
  get transfer_forbidden_body() {
    return translate("ko", "admin_s7sb_store_rel_transfer_forbidden_body");
  },
  get detach_forbidden() {
    return translate("ko", "admin_s7sb_store_rel_detach_forbidden");
  },
  get primary_confirm() {
    return translate("ko", "admin_member_copy_confirm");
  },
  get anomaly_multi() {
    return translate("ko", "admin_s7sb_store_rel_anomaly_multi");
  },
} as const;
