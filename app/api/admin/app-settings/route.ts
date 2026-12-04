import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionForApiUser } from "@/lib/admin/require-admin-permission";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import {
  appendSettingChangeLogs,
  buildSettingChangeLogs,
  createDefaultAppSettingsBundle,
  loadAppSettingsBundleFromDb,
  loadAppSettingsBundleWithVersion,
  saveAppSettingsBundleCas,
  type AppSettingsBundleV1,
} from "@/lib/admin-settings/app-settings-db";
import { validateAppSettingsPatch } from "@/lib/admin-settings/app-settings-patch-validation";
import {
  ADMIN_EXPECTED_UPDATED_AT_REQUIRED,
  ADMIN_STALE_UPDATED_AT,
  sameUpdatedAtInstant,
} from "@/lib/admin/concurrency/admin-expected-updated-at";
import type { AppSettings } from "@/lib/types/admin-settings";
import { DEFAULT_APP_SETTINGS, TRADE_APP_SETTINGS_KEYS } from "@/lib/admin-settings/admin-settings-utils";
import { invalidateAppSettingsServerCache } from "@/lib/admin-settings/get-app-settings-server";
import {
  parseAdminJsonListPage,
  sliceAdminJsonList,
  sortAdminJsonListNewestFirst,
} from "@/lib/admin/pagination/admin-json-list-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 화면이 본 판 — 문자열(행 있음) 또는 null(행 없음). 키가 없거나 다른 형이면 undefined(= 400). */
function readExpectedVersion(body: Record<string, unknown>): string | null | undefined {
  if (!Object.prototype.hasOwnProperty.call(body, "expectedUpdatedAt")) return undefined;
  const v = body.expectedUpdatedAt;
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  return v.trim() || null;
}

function sameVersion(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  if (a === "present" || b === "present") return a === b;
  return sameUpdatedAtInstant(a, b);
}

function mergeSettings(base: AppSettings, incoming: Partial<AppSettings>): AppSettings {
  return {
    ...base,
    ...incoming,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 관리자 설정 번들 조회.
 * `?part=change-logs` — 변경 이력만 서버 페이지로 (`limit` 20/50/100 · `offset`) → `{ items, total }` (R7).
 * 파라미터가 없으면 기존 번들 응답 그대로.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  if (req.nextUrl.searchParams.get("part") === "change-logs") {
    try {
      const loaded = await loadAppSettingsBundleFromDb(getSupabaseServer());
      if (!loaded.ok && loaded.reason !== "missing_table") {
        return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
      }
      const logs = loaded.ok ? loaded.bundle.changeLogs ?? [] : [];
      return NextResponse.json({
        ok: true,
        ...sliceAdminJsonList(sortAdminJsonListNewestFirst(logs), parseAdminJsonListPage(req.nextUrl.searchParams)),
      });
    } catch {
      return NextResponse.json({ ok: false, error: "server_config" }, { status: 503 });
    }
  }

  try {
    const sb = getSupabaseServer();
    const loaded = await loadAppSettingsBundleWithVersion(sb);
    if (loaded.ok) {
      // SY3: 저장할 때 이 판을 `expectedUpdatedAt` 으로 돌려보낸다 (다르면 409)
      return NextResponse.json({ ok: true, bundle: loaded.bundle, source: loaded.source, updatedAt: loaded.version });
    }
    return NextResponse.json({
      ok: true,
      bundle: createDefaultAppSettingsBundle(),
      source: "default",
      // 재감사 v2 §4-9 — DB 원문은 로그로만, 응답은 고정 사유 코드
      hint: loaded.reason,
    });
  } catch (e) {
    console.error("[admin app-settings GET]", "load_failed", e);
    return NextResponse.json({
      ok: true,
      bundle: createDefaultAppSettingsBundle(),
      source: "default",
      hint: "load_failed",
    });
  }
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  let body: Record<string, unknown>;
  try {
    const parsed = (await req.json()) as unknown;
    body = parsed != null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const settingsRaw = body.settings;
  /**
   * 어드민 감사 2단계 PM9 (2026-12-03) — 앱 설정 쓰기 = 운영 설정 권한(settings).
   * 단, 마켓 › 거래 정책 화면이 거래 정책 칸만 저장할 때는 거래 Admin 가드(Owner 결정 O-2: 활성 관리자 전원)를 그대로 쓴다.
   * 거래 정책 밖의 칸이 하나라도 있거나 옛 통째 교체(bundle) 본문이면 settings.
   */
  const tradeOnly =
    body.bundle === undefined &&
    settingsRaw != null &&
    typeof settingsRaw === "object" &&
    Object.keys(settingsRaw).length > 0 &&
    Object.keys(settingsRaw).every((k) => (TRADE_APP_SETTINGS_KEYS as readonly string[]).includes(k));
  const permGate = tradeOnly ? await requireTradeAdmin() : await requireAdminPermissionForApiUser(admin, "settings");
  if (!permGate.ok) return permGate.response;
  const reason = parseAdminReason(body.reason);

  /** 어드민 감사 5단계 SY2 — 통째 교체(`bundle`) 입력 삭제. 바뀐 칸(`settings`)만 받는다. */
  if (body.bundle !== undefined) {
    return NextResponse.json({ ok: false, error: "bundle_not_supported" }, { status: 400 });
  }
  /** SY2 — 키별 형식 검사 (모르는 키·형식 틀림 → 400, 잘라 맞추기 없음) */
  const checked = validateAppSettingsPatch(settingsRaw);
  if (!checked.ok) {
    return NextResponse.json({ ok: false, error: checked.error, ...(checked.key ? { key: checked.key } : {}) }, { status: 400 });
  }
  /** SY3 — 화면이 본 판. 없으면 400, 다르면 409 (다른 화면이 바꾼 칸을 옛 값으로 덮지 않는다) */
  const expected = readExpectedVersion(body);
  if (expected === undefined) {
    return NextResponse.json({ ok: false, error: ADMIN_EXPECTED_UPDATED_AT_REQUIRED }, { status: 400 });
  }

  try {
    const sb = getSupabaseServer();
    const loaded = await loadAppSettingsBundleWithVersion(sb);
    if (!loaded.ok && loaded.reason === "error") {
      return NextResponse.json({ ok: false, error: "load_failed" }, { status: 503 });
    }
    const current = loaded.version;
    if (!sameVersion(expected, current)) {
      return NextResponse.json({ ok: false, error: ADMIN_STALE_UPDATED_AT, updatedAt: current }, { status: 409 });
    }
    const baseBundle = loaded.ok ? loaded.bundle : createDefaultAppSettingsBundle();
    const before = { ...DEFAULT_APP_SETTINGS, ...baseBundle.settings };
    const after = mergeSettings(before, checked.patch);
    const { data: prof } = await sb
      .from("profiles")
      .select("display_name, nickname, username")
      .eq("id", admin.userId)
      .maybeSingle();
    const nick = labelFromDisplayAndUsername(
      String(prof?.display_name ?? prof?.nickname ?? ""),
      String(prof?.username ?? "")
    );
    const logs = buildSettingChangeLogs(before, checked.patch, admin.userId, nick || "admin");
    const nextBundle: AppSettingsBundleV1 = {
      version: 1,
      settings: after,
      changeLogs: appendSettingChangeLogs(baseBundle, logs).changeLogs,
    };

    const saved = await saveAppSettingsBundleCas(sb, nextBundle, current);
    if (!saved.ok) {
      return NextResponse.json({ ok: false, error: saved.error }, { status: saved.status });
    }
    invalidateAppSettingsServerCache();
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "app_settings",
      targetId: "global",
      action: "app_settings.update",
      before: before as unknown as Record<string, unknown>,
      after: {
        ...(nextBundle.settings as unknown as Record<string, unknown>),
        changedKeys: Object.keys(checked.patch),
        // 초기화(dataReset L3) 확인창 사유 — 선택 (저장은 L1 이라 사유 없음)
        ...(reason ? { reason } : {}),
      },
    });
    return NextResponse.json({ ok: true, bundle: nextBundle, updatedAt: saved.updatedAt });
  } catch {
    return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
  }
}
