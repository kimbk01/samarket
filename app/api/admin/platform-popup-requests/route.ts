import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import {
  isPlatformPopupOwnerRequestStatus,
  type PlatformPopupOwnerRequestStatus,
} from "@/lib/platform-popup/owner-request-types";
import { enrichPlatformPopupOwnerRequestsForAdmin } from "@/lib/platform-popup/enrich-admin-request-presentation";
import { listPlatformPopupOwnerRequestsForAdmin } from "@/lib/platform-popup/owner-request-loader";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/platform-popup-requests */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  const sp = new URL(req.url).searchParams;
  const statusRaw = sp.get("status");
  const status: PlatformPopupOwnerRequestStatus | "open" | "all" | undefined =
    statusRaw === "open" || statusRaw === "all"
      ? statusRaw
      : statusRaw && isPlatformPopupOwnerRequestStatus(statusRaw)
        ? statusRaw
        : "open";

  const result = await listPlatformPopupOwnerRequestsForAdmin(sb, {
    status,
    storeId: sp.get("storeId") ?? undefined,
  });
  if (result.error) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
  }
  try {
    const items = await enrichPlatformPopupOwnerRequestsForAdmin(sb, result.items);
    return NextResponse.json({ ok: true, items });
  } catch (e) {
    return serviceErrorResponse(e instanceof Error ? e.message : "enrich_failed", 500, "enrich_failed", "[/api/admin/platform-popup-requests GET]");
  }
}
