import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { createHash, randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  checkOsLaunchLogo,
  isOsLaunchPendingChanged,
  osLaunchBuildLogoPublicUrl,
} from "@/lib/os-launch/contract";
import {
  getOsLaunchBuildConfig,
  loadOsLaunchPending,
  removeOsLaunchLogo,
  saveOsLaunchPending,
  signOsLaunchLogoUrl,
  uploadOsLaunchLogo,
} from "@/lib/os-launch/server";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** R17-OS admin: upload the NEXT BUILD logo (transparent PNG). Apps never read it at runtime. */
export async function POST(req: NextRequest) {
  // 플랫폼 감사 v3 §3-7 · 결정 2 (2026-12-02): OS 시작 화면·첫 진입 화면 한 화면 = settings 키 (최고관리자 허용 — admin-route-access.ts 와 같음)
  const gate = await requireAdminPermission("settings");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_form" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "file_required" }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkOsLaunchLogo(bytes);
  if (!check.ok) return NextResponse.json({ ok: false, error: check.error }, { status: 400 });

  const loaded = await loadOsLaunchPending(sb);
  if (!loaded.ok) return adminErrorResponse(loaded.error, 500);
  const build = getOsLaunchBuildConfig();
  const backgroundColor = loaded.pending?.backgroundColor ?? build.backgroundColor;

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = `pending/${randomUUID()}.png`;
  const uploaded = await uploadOsLaunchLogo(sb, path, bytes);
  if (!uploaded.ok) return adminErrorResponse(uploaded.error, 500);

  const saved = await saveOsLaunchPending(
    sb,
    {
      backgroundColor,
      logo: { source: path, width: check.info.width, height: check.info.height, sha256 },
    },
    admin.userId,
    // 어드민 감사 5단계 PR3: 위에서 읽은 판 — 그 사이 다른 저장이 있으면 409 (올린 파일은 지운다)
    loaded.pending?.updatedAt ?? null
  );
  if (!saved.ok) {
    await removeOsLaunchLogo(sb, path);
    return NextResponse.json({ ok: false, error: saved.error }, { status: saved.error === "stale_updated_at" ? 409 : 500 });
  }

  const previousPath = loaded.pending?.logo?.source;
  if (previousPath && previousPath !== path) await removeOsLaunchLogo(sb, previousPath);

  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "os_launch_pending",
    targetId: "global",
    action: "os_launch_pending.logo_upload",
    before: { logoPath: previousPath ?? null },
    after: { path, size: bytes.byteLength, contentType: "image/png", sha256, backgroundColor },
  });

  return NextResponse.json({
    ok: true as const,
    build: { ...build, logoUrl: osLaunchBuildLogoPublicUrl(build.logo.source) },
    pending: { ...saved.pending, logoUrl: await signOsLaunchLogoUrl(sb, path) },
    pendingChanged: isOsLaunchPendingChanged(build, saved.pending),
    applyModel: "next_native_build" as const,
  });
}
