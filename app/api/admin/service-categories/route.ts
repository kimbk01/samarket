import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionForApiUser } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { isProductionDeploy } from "@/lib/config/deploy-surface";
import {
  loadServiceCategoriesBundleFromDb,
  saveServiceCategoriesBundleToDb,
} from "@/lib/admin-settings/service-categories-db";
import type { ServiceCategoriesBundleV1 } from "@/lib/admin-settings/service-categories-state";
import { createDefaultServiceCategoriesBundle } from "@/lib/admin-settings/service-categories-state";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isBundle(x: unknown): x is ServiceCategoriesBundleV1 {
  if (x == null || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return o.version === 1 && Array.isArray(o.categories) && Array.isArray(o.subcategories);
}

export async function GET() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  try {
    const sb = getSupabaseServer();
    const loaded = await loadServiceCategoriesBundleFromDb(sb);
    if (loaded.ok) {
      return NextResponse.json({ ok: true, bundle: loaded.bundle, source: loaded.source });
    }
    if (loaded.reason === "missing_table") {
      return NextResponse.json({
        ok: true,
        bundle: createDefaultServiceCategoriesBundle(),
        source: "default" as const,
        hint: loaded.message,
      });
    }
    return internalErrorResponse("load_failed", "[/api/admin/service-categories GET]", loaded);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!isProductionDeploy()) {
      return NextResponse.json({
        ok: true,
        bundle: createDefaultServiceCategoriesBundle(),
        source: "default" as const,
        hint: msg,
      });
    }
    return NextResponse.json({ ok: false, error: "server_config" }, { status: 503 });
  }
}

export async function PUT(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  /** 어드민 감사 2단계 PM9 — 서비스 분류 쓰기 = 운영 설정 권한 (2026-12-03) */
  const permGate = await requireAdminPermissionForApiUser(admin, "settings");
  if (!permGate.ok) return permGate.response;

  let body: { bundle?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  if (!isBundle(body.bundle)) {
    return NextResponse.json({ ok: false, error: "invalid_bundle" }, { status: 400 });
  }

  try {
    const sb = getSupabaseServer();
    const saved = await saveServiceCategoriesBundleToDb(sb, body.bundle);
    if (!saved.ok) {
      return NextResponse.json({ ok: false, error: saved.error }, { status: 503 });
    }
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "service_categories_bundle",
      targetId: "global",
      action: "service_categories_bundle.update",
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 503 });
  }
}
