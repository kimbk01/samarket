import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { adminGiftProfileLabel, loadAdminGiftProfileMap } from "@/lib/gift-certificate/admin-gift-ops-profile";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { adminGiftIlikePattern, parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * GET /api/admin/gift-certificates/audit-events — 처리 기록 = 실제 `gift_admin_events` 행만 (플랫폼 감사 v3 §3-4).
 * 예전의 다른 표를 섞어 만든 합성 기록(synthetic stream)은 지웠다 — 기록이 없으면 빈 목록(화면 「기록 없음」).
 * 서버 쪽 넘김(`page`·`size`) · 검색(`q` = 처리 종류·사유·참조) · 거름(`event`·`entityType`·`entityId`).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;
  const url = new URL(req.url);
  const page = parseAdminGiftListPage(url.searchParams);
  const eventFilter = s(url.searchParams.get("event")).toUpperCase();
  const entityType = s(url.searchParams.get("entityType")).toLowerCase();
  const entityId = s(url.searchParams.get("entityId"));

  let query = sb
    .from(GIFT_TABLES.adminEvents)
    .select("id, entity_type, entity_id, event_type, operator_id, reason, reference, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page.from, page.to);
  if (entityType) query = query.eq("entity_type", entityType);
  if (entityId) query = query.eq("entity_id", entityId);
  if (eventFilter) query = query.ilike("event_type", adminGiftIlikePattern(eventFilter));
  if (page.q) {
    const like = adminGiftIlikePattern(page.q);
    query = query.or(`event_type.ilike.${like},reason.ilike.${like},reference.ilike.${like}`);
  }

  const { data, error, count } = await query;
  if (error) {
    return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
  }

  const rows = (data ?? []) as Record<string, unknown>[];
  const profiles = await loadAdminGiftProfileMap(
    sb,
    rows.map((r) => s(r.operator_id)).filter(Boolean)
  );
  const events = rows.map((r) => ({
    id: s(r.id),
    eventType: s(r.event_type),
    at: s(r.created_at),
    entityType: s(r.entity_type),
    entityId: s(r.entity_id),
    operatorLabel: r.operator_id == null ? null : adminGiftProfileLabel(profiles.get(s(r.operator_id))),
    reason: r.reason == null ? null : s(r.reason),
    reference: r.reference == null ? null : s(r.reference),
  }));

  return NextResponse.json({
    ok: true,
    events,
    total: count ?? events.length,
    page: page.page,
    size: page.size,
    source: "gift_admin_events",
  });
}
