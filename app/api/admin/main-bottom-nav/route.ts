import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { MAIN_BOTTOM_NAV_SERVER_CACHE_TAG } from "@/lib/main-menu/load-main-bottom-nav-items-server";
import { MAIN_BOTTOM_NAV_SETTINGS_KEY } from "@/lib/main-menu/main-bottom-nav-key";
import {
  getDefaultMainBottomNavAdminRows,
  resolveMainBottomNavAdminRows,
  resolveMainBottomNavDisplayItems,
  validateMainBottomNavPayload,
} from "@/lib/main-menu/resolve-main-bottom-nav";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  adminSettingVersionsFromRows,
  casWriteAdminSetting,
  checkExpectedAdminSettingVersions,
} from "@/lib/admin/concurrency/admin-settings-cas";

/**
 * 플랫폼 감사 v3 §3-8 (2026-12-02): 동시 저장 보호 — 화면이 읽은 `updated_at`(행 없으면 null)을 본문 `expectedUpdatedAt` 으로 보낸다.
 * 없으면 400 expected_updated_at_required, 지금 값과 다르면 409 stale_updated_at (홈 구성 `expectedRevision` 과 같은 방식).
 */
async function readMainBottomNavRow(sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>) {
  const { data, error } = await sb
    .from("admin_settings")
    .select("key, value_json, updated_at")
    .eq("key", MAIN_BOTTOM_NAV_SETTINGS_KEY)
    .maybeSingle();
  if (error) {
    const missing = Boolean(error.message?.includes("admin_settings") && error.message.includes("does not exist"));
    return { ok: false as const, error: missing ? "table_missing" : "load_failed" };
  }
  const version = adminSettingVersionsFromRows([MAIN_BOTTOM_NAV_SETTINGS_KEY], data ? [data] : [])[
    MAIN_BOTTOM_NAV_SETTINGS_KEY
  ];
  return { ok: true as const, valueJson: (data?.value_json ?? null) as unknown, version };
}

function checkExpected(body: unknown, version: string | null) {
  const raw =
    body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "expectedUpdatedAt")
      ? { [MAIN_BOTTOM_NAV_SETTINGS_KEY]: (body as { expectedUpdatedAt?: unknown }).expectedUpdatedAt }
      : null;
  return checkExpectedAdminSettingVersions(raw, [MAIN_BOTTOM_NAV_SETTINGS_KEY], {
    [MAIN_BOTTOM_NAV_SETTINGS_KEY]: version,
  });
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json, updated_at")
    .eq("key", MAIN_BOTTOM_NAV_SETTINGS_KEY)
    .maybeSingle();

  if (error) {
    if (error.message?.includes("admin_settings") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    console.error("[GET admin main-bottom-nav]", error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }

  const valueJson = data?.value_json ?? null;
  const fromDb = valueJson != null && typeof valueJson === "object";
  /** 동시 저장 보호 토큰 — 저장 때 `expectedUpdatedAt` 으로 그대로 돌려보낸다 (행 없음 = null) */
  const revision = adminSettingVersionsFromRows(
    [MAIN_BOTTOM_NAV_SETTINGS_KEY],
    data ? [{ key: MAIN_BOTTOM_NAV_SETTINGS_KEY, updated_at: data.updated_at }] : []
  )[MAIN_BOTTOM_NAV_SETTINGS_KEY];

  return NextResponse.json({
    ok: true as const,
    from_db: fromDb,
    updated_at: data?.updated_at ?? null,
    revision,
    items: resolveMainBottomNavAdminRows(valueJson),
    preview_visible: resolveMainBottomNavDisplayItems(valueJson),
  });
}

export async function PUT(req: NextRequest) {
  // G-18: 앱 공통 설정 쓰기 = settings 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("settings");
  if (!gate.ok) return gate.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const validated = validateMainBottomNavPayload(body);
  if (!validated.ok) {
    return NextResponse.json({ ok: false, error: validated.error }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const before = await readMainBottomNavRow(sb);
  if (!before.ok) {
    return NextResponse.json({ ok: false, error: before.error }, { status: before.error === "table_missing" ? 503 : 500 });
  }
  const expected = checkExpected(body, before.version);
  if (!expected.ok) {
    return NextResponse.json({ ok: false, error: expected.error }, { status: expected.status });
  }

  const written = await casWriteAdminSetting(sb, {
    key: MAIN_BOTTOM_NAV_SETTINGS_KEY,
    prev: before.version,
    op: { kind: "upsert", valueJson: validated.payload },
  });
  if (!written.ok) {
    if (written.status === 500) console.error("[PUT admin main-bottom-nav]", written.error);
    return NextResponse.json(
      { ok: false, error: written.status === 500 ? "save_failed" : written.error },
      { status: written.status }
    );
  }

  const actorId = await getRouteUserId();
  const rm = getAuditRequestMeta(req);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actorId,
    target_type: "main_bottom_nav",
    target_id: "global",
    action: "main_bottom_nav.update",
    before_json: before.valueJson != null ? { value_json: before.valueJson } : null,
    after_json: { value_json: validated.payload },
    ip: rm.ip,
    user_agent: rm.userAgent,
  });
  revalidateTag(MAIN_BOTTOM_NAV_SERVER_CACHE_TAG, "default");

  return NextResponse.json({
    ok: true as const,
    from_db: true,
    updated_at: written.updatedAt,
    revision: written.updatedAt,
    items: resolveMainBottomNavAdminRows(validated.payload),
    preview_visible: resolveMainBottomNavDisplayItems(validated.payload),
  });
}

/** 저장된 설정 지우기 → 앱은 기본 하단 탭 사용 (본문 `{ reason, expectedUpdatedAt }`) */
export async function DELETE(req: NextRequest) {
  // G-18: 앱 공통 설정 쓰기 = settings 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("settings");
  if (!gate.ok) return gate.response;

  // R2 — 기본값 초기화(dataReset, L3)는 처리 사유 필수 (본문 { reason }). 감사 after_json.reason 에 남긴다.
  const delBody = (await req.json().catch(() => ({}))) as { reason?: unknown; expectedUpdatedAt?: unknown };
  const reason = parseAdminReason(delBody.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const before = await readMainBottomNavRow(sb);
  if (!before.ok) {
    return NextResponse.json({ ok: false, error: before.error }, { status: before.error === "table_missing" ? 503 : 500 });
  }
  const expected = checkExpected(delBody, before.version);
  if (!expected.ok) {
    return NextResponse.json({ ok: false, error: expected.error }, { status: expected.status });
  }

  const removed = await casWriteAdminSetting(sb, {
    key: MAIN_BOTTOM_NAV_SETTINGS_KEY,
    prev: before.version,
    op: { kind: "delete" },
  });
  if (!removed.ok) {
    if (removed.status === 500) console.error("[DELETE admin main-bottom-nav]", removed.error);
    return NextResponse.json(
      { ok: false, error: removed.status === 500 ? "save_failed" : removed.error },
      { status: removed.status }
    );
  }

  const actorId = await getRouteUserId();
  const rm = getAuditRequestMeta(req);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actorId,
    target_type: "main_bottom_nav",
    target_id: "global",
    action: "main_bottom_nav.reset",
    before_json: before.valueJson != null ? { value_json: before.valueJson } : null,
    after_json: { reset: true, reason },
    ip: rm.ip,
    user_agent: rm.userAgent,
  });
  revalidateTag(MAIN_BOTTOM_NAV_SERVER_CACHE_TAG, "default");

  const defaults = getDefaultMainBottomNavAdminRows();
  return NextResponse.json({
    ok: true as const,
    from_db: false,
    updated_at: null,
    revision: null,
    items: defaults,
    preview_visible: resolveMainBottomNavDisplayItems(null),
  });
}
