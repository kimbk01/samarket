import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  parsePlacementOrderBody,
  savePlacementOrder,
} from "@/lib/admin/ads-console/placements/server/save-placement-order";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/ads-console/placements/order — 「순서 저장」 (광고 설계 v4 §6-7 · 결함 7-8 · 7-9).
 * body `{ spot, target?, items: [{ id, expected }] (위가 먼저), revision? }`.
 * 「위가 먼저」를 표마다 순서 칸 방향으로 바꿔 쓴다. 읽은 값과 다르면 409(다른 관리자 저장을 덮어쓰지 않음).
 * 권한 = 그 표의 원래 편집 키 (DIPICK = business · 홈 배너 = settings · 그 밖 = ads).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const raw = await req.json().catch(() => null);
  const parsed = parsePlacementOrderBody(raw);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  return savePlacementOrder(req, sb, parsed.body);
}
