import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  adminGiftProfileLabel,
  loadAdminGiftProfileMap,
} from "@/lib/gift-certificate/admin-gift-ops-profile";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { adminGiftIlikePattern, parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";

/** 판매 신청 상태 거름 — `pending` = 처리 대기(제출·심사 중). 플랫폼 운영 홈 「상품권 판매 신청 대기」와 같은 조건. */
const APPLICATION_STATUS_GROUPS: Record<string, readonly string[]> = {
  pending: ["submitted", "under_review"],
  approved: ["approved"],
  rejected: ["rejected"],
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/gift-certificates/applications — 판매 신청 목록.
 * 플랫폼 감사 v3 §3-4: 서버 쪽 넘김(`page`·`size`) · 검색(`q` = 신청 제목·매장 이름) · 상태(`status` = pending|approved|rejected) · 전체 건수.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sp = new URL(req.url).searchParams;
  const page = parseAdminGiftListPage(sp);
  const status = sp.get("status")?.trim() || "";
  let q = gate.sb
    .from(GIFT_TABLES.applications)
    .select(
      "id, store_id, owner_user_id, title, requested_face_value, requested_purchase_price, image_url, status, design_notes, rejection_reason, created_at, updated_at, stores(store_name, slug)",
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .range(page.from, page.to);
  const group = APPLICATION_STATUS_GROUPS[status];
  if (group) q = q.in("status", [...group]);
  else if (status) q = q.eq("status", status);
  if (page.q) {
    const like = adminGiftIlikePattern(page.q);
    const { data: storeHits } = await gate.sb.from("stores").select("id").ilike("store_name", like).limit(200);
    const storeIds = ((storeHits ?? []) as { id?: string }[]).map((r) => String(r.id ?? "")).filter(Boolean);
    q = storeIds.length
      ? q.or(`title.ilike.${like},store_id.in.(${storeIds.join(",")})`)
      : q.ilike("title", like);
  }

  const { data, error, count } = await q;
  if (error) {
    return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
  }

  const ownerIds = (data ?? []).map((raw) => String((raw as { owner_user_id?: string }).owner_user_id ?? ""));
  const profiles = await loadAdminGiftProfileMap(gate.sb, ownerIds);

  const applications = (data ?? []).map((raw) => {
    const row = raw as Record<string, unknown>;
    const storesRaw = row.stores;
    const storeObj = Array.isArray(storesRaw) ? storesRaw[0] : storesRaw;
    const storeName =
      storeObj && typeof storeObj === "object" && (storeObj as { store_name?: unknown }).store_name != null
        ? String((storeObj as { store_name: unknown }).store_name)
        : "";
    const ownerUserId = String(row.owner_user_id);
    return {
      id: String(row.id),
      store_id: String(row.store_id),
      store_name: storeName,
      owner_user_id: ownerUserId,
      owner_label: adminGiftProfileLabel(profiles.get(ownerUserId)),
      title: String(row.title ?? ""),
      requested_face_value: Math.trunc(Number(row.requested_face_value) || 0),
      requested_purchase_price:
        row.requested_purchase_price == null
          ? null
          : Math.trunc(Number(row.requested_purchase_price) || 0),
      image_url: row.image_url == null ? null : String(row.image_url),
      status: String(row.status ?? ""),
      design_notes: row.design_notes == null ? null : String(row.design_notes),
      rejection_reason: row.rejection_reason == null ? null : String(row.rejection_reason),
      created_at: String(row.created_at ?? ""),
      updated_at: String(row.updated_at ?? ""),
    };
  });

  return NextResponse.json({ ok: true, applications, total: count ?? applications.length, page: page.page, size: page.size });
}
