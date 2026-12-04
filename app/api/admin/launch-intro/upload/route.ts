import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  createLaunchIntroDraftUpload,
  finalizeLaunchIntroDraftUpload,
  signLaunchIntroDraftImage,
} from "@/lib/launch-intro/server";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Draft asset upload (private bucket), two steps so files never pass through the function body:
 *   { action: "start", mime, bytes }  → { path, signedUrl }   (browser PUTs the file to signedUrl)
 *   { action: "finish", path }        → { kind, ref, url }   (server inspects the stored bytes)
 * The server-side asset authority decides type / size / codec; rejected objects are deleted.
 */
export async function POST(req: NextRequest) {
  // 광고 SSOT §4 (2026-11-07): 인트로·시작 화면 쓰기 = ads 키 (광고 메뉴 안의 기능 · 메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  let body: { action?: unknown; mime?: unknown; bytes?: unknown; path?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (body.action === "start") {
    const res = await createLaunchIntroDraftUpload(sb, { mime: body.mime, bytes: body.bytes });
    if (!res.ok) return adminErrorResponse(res.error, res.status ?? 500);
    return NextResponse.json({ ok: true, path: res.path, signedUrl: res.signedUrl });
  }
  if (body.action === "finish") {
    const res = await finalizeLaunchIntroDraftUpload(sb, body.path);
    if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status ?? 500 });
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "launch_intro_asset",
      targetId: res.ref.draftPath ?? String(body.path ?? ""),
      action: "launch_intro_asset.upload",
      after: { path: res.ref.draftPath ?? null, kind: res.kind, size: res.ref.bytes, contentType: res.ref.mime },
    });
    const url = res.ref.draftPath ? await signLaunchIntroDraftImage(sb, res.ref.draftPath) : null;
    return NextResponse.json({ ok: true, kind: res.kind, ref: res.ref, url });
  }
  return NextResponse.json({ ok: false, error: "action_invalid" }, { status: 400 });
}
