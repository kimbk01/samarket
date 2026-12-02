import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  isOsLaunchPendingChanged,
  normalizeOsLaunchHex,
  osLaunchBuildLogoPublicUrl,
  type OsLaunchPending,
} from "@/lib/os-launch/contract";
import {
  getOsLaunchBuildConfig,
  loadOsLaunchPending,
  removeOsLaunchLogo,
  saveOsLaunchPending,
  signOsLaunchLogoUrl,
} from "@/lib/os-launch/server";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { loadAppEntryInstalls } from "@/lib/admin/app-entry/overview-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Sb = NonNullable<ReturnType<typeof tryGetSupabaseForStores>>;

/** R17-OS admin: CURRENT BUILD (repo) vs NEXT BUILD / PENDING (DB). Never read by apps. */
async function snapshot(sb: Sb, pending: OsLaunchPending | null) {
  const build = getOsLaunchBuildConfig();
  const pendingLogoUrl = pending?.logo ? await signOsLaunchLogoUrl(sb, pending.logo.source) : null;
  return {
    ok: true as const,
    build: { ...build, logoUrl: osLaunchBuildLogoPublicUrl(build.logo.source) },
    pending: pending ? { ...pending, logoUrl: pendingLogoUrl } : null,
    pendingChanged: isOsLaunchPendingChanged(build, pending),
    applyModel: "next_native_build" as const,
  };
}

export async function GET() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const [loaded, installs] = await Promise.all([
    loadOsLaunchPending(sb),
    // 앱 진입 어드민 v3 §5: 「지금 앱」 줄의 설치된 앱 버전 (user_devices.app_version · 「한눈에 보기」와 같은 함수)
    loadAppEntryInstalls(sb).catch(() => ({ ok: false as const, error: "user_devices_read_failed" })),
  ]);
  if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: 500 });
  return NextResponse.json({ ...(await snapshot(sb, loaded.pending)), installs });
}

/**
 * Save NEXT BUILD background color, or reset the pending logo to the current build logo.
 * Body: { backgroundColor: "#RRGGBB", resetLogo?: boolean }
 */
export async function PUT(req: NextRequest) {
  // 플랫폼 감사 v3 §3-7 · 결정 2 (2026-12-02): OS 시작 화면·첫 진입 화면 한 화면 = settings 키 (최고관리자 허용 — admin-route-access.ts 와 같음)
  const gate = await requireAdminPermission("settings");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  let body: { backgroundColor?: unknown; resetLogo?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const color = normalizeOsLaunchHex(body.backgroundColor);
  if (!color) return NextResponse.json({ ok: false, error: "invalid_color" }, { status: 400 });

  const resetLogo = body.resetLogo === true;
  const before = resetLogo ? await loadOsLaunchPending(sb) : null;
  const saved = await saveOsLaunchPending(
    sb,
    { backgroundColor: color, ...(resetLogo ? { logo: null } : {}) },
    admin.userId
  );
  if (!saved.ok) return NextResponse.json({ ok: false, error: saved.error }, { status: 500 });
  // Reset → the old pending logo object is no longer referenced; remove it from private storage.
  const oldPath = before?.ok ? before.pending?.logo?.source : undefined;
  if (oldPath) await removeOsLaunchLogo(sb, oldPath);
  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "os_launch_pending",
    targetId: "global",
    action: "os_launch_pending.update",
    after: { backgroundColor: color, resetLogo },
  });
  return NextResponse.json(await snapshot(sb, saved.pending));
}
