import type { SupabaseClient } from "@supabase/supabase-js";
import {
  STARTUP_CONFIG_SETTINGS_KEY,
  BUNDLED_STARTUP_CONFIG,
  normalizeStartupConfig,
  type StartupConfig,
} from "@/lib/startup/startup-config";
import {
  invalidateAdminSettingSharedCache,
  readAdminSettingShared,
} from "@/lib/admin-settings/admin-setting-shared-cache.server";
import {
  adminSettingVersionsFromRows,
  casWriteAdminSetting,
  type AdminSettingVersionToken,
} from "@/lib/admin/concurrency/admin-settings-cas";
import { ADMIN_STALE_UPDATED_AT, sameUpdatedAtInstant } from "@/lib/admin/concurrency/admin-expected-updated-at";

function isMissingAdminSettings(err: { message?: string; code?: string }): boolean {
  const m = (err.message ?? "").toLowerCase();
  return err.code === "42P01" || (m.includes("relation") && m.includes("admin_settings"));
}

type StartupConfigLoad =
  | {
      ok: true;
      config: StartupConfig;
      source: "db" | "default";
      /** 어드민 감사 5단계 PR3 — 저장된 판(`admin_settings.updated_at` 토큰, 행 없음 = null). 관리자 조회에서만 채운다. */
      version?: AdminSettingVersionToken;
    }
  | { ok: false; reason: "missing_table" | "error"; message?: string };

function interpretStartupConfigRead(
  data: { value_json?: unknown } | null,
  error: { message?: string; code?: string } | null
): StartupConfigLoad {
  if (error) {
    if (isMissingAdminSettings(error)) {
      return { ok: false, reason: "missing_table", message: error.message };
    }
    return { ok: false, reason: "error", message: error.message };
  }

  const raw = data?.value_json;
  if (raw == null) {
    // cold_boot_intro_v1 and other Intro-shaped keys are NOT boot authority.
    return { ok: true, config: { ...BUNDLED_STARTUP_CONFIG }, source: "default" };
  }
  return { ok: true, config: normalizeStartupConfig(raw), source: "db" };
}

/** 캐시 없이 — 관리자 화면·저장(버전 계산). PR3: 판(updated_at)도 같은 SELECT 로 읽는다. */
export async function loadStartupConfigFromDb(sb: SupabaseClient): Promise<StartupConfigLoad> {
  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json, updated_at")
    .eq("key", STARTUP_CONFIG_SETTINGS_KEY)
    .maybeSingle();
  const row = data as { value_json?: unknown; updated_at?: unknown } | null;
  const loaded = interpretStartupConfigRead(row, error);
  if (!loaded.ok) return loaded;
  const version =
    adminSettingVersionsFromRows(
      [STARTUP_CONFIG_SETTINGS_KEY],
      row ? [{ key: STARTUP_CONFIG_SETTINGS_KEY, updated_at: row.updated_at }] : []
    )[STARTUP_CONFIG_SETTINGS_KEY] ?? null;
  return { ...loaded, version };
}

function sameVersion(a: AdminSettingVersionToken, b: AdminSettingVersionToken): boolean {
  if (a === null || b === null) return a === b;
  if (a === "present" || b === "present") return a === b;
  return sameUpdatedAtInstant(a, b);
}

/** 공개 `/api/app/startup-config` — 인스턴스 공유 캐시(저장 시 즉시 만료). 공유 캐시 실패 시 `sb` 로 직접. */
export async function loadStartupConfigShared(sb: SupabaseClient): Promise<StartupConfigLoad> {
  const { data, error } = await readAdminSettingShared(STARTUP_CONFIG_SETTINGS_KEY, sb);
  return interpretStartupConfigRead(data, error);
}

/**
 * 어드민 감사 5단계 PR3 — 판 대조 저장. `expected` = 화면이 읽은 판(null = 행 없음).
 * 다르면 409 `stale_updated_at` (다른 관리자가 먼저 저장) — 덮어쓰지 않는다. 쓰기는 이전 판 조건부(CAS).
 * `previousValueJson` = 저장 전 값(감사 기록용, 같은 조회에서 얻음).
 */
export async function saveStartupConfigToDb(
  sb: SupabaseClient,
  config: StartupConfig,
  expected: AdminSettingVersionToken
): Promise<
  | { ok: true; previousValueJson: unknown }
  | { ok: false; status: 409 | 500 | 503; error: string }
> {
  const { data, error: readError } = await sb
    .from("admin_settings")
    .select("value_json, updated_at")
    .eq("key", STARTUP_CONFIG_SETTINGS_KEY)
    .maybeSingle();
  if (readError) {
    if (isMissingAdminSettings(readError)) return { ok: false, status: 503, error: "admin_settings_missing" };
    return { ok: false, status: 500, error: "load_failed" };
  }
  const row = data as { value_json?: unknown; updated_at?: unknown } | null;
  const current =
    adminSettingVersionsFromRows(
      [STARTUP_CONFIG_SETTINGS_KEY],
      row ? [{ key: STARTUP_CONFIG_SETTINGS_KEY, updated_at: row.updated_at }] : []
    )[STARTUP_CONFIG_SETTINGS_KEY] ?? null;
  if (!sameVersion(expected, current)) return { ok: false, status: 409, error: ADMIN_STALE_UPDATED_AT };

  const previous = interpretStartupConfigRead(row, null);
  const prevVersion =
    previous.ok && previous.source === "db" ? previous.config.version : BUNDLED_STARTUP_CONFIG.version;
  const next = normalizeStartupConfig({
    ...config,
    version: Math.max(2, prevVersion + 1),
    updatedAt: new Date().toISOString(),
  });
  const written = await casWriteAdminSetting(sb, {
    key: STARTUP_CONFIG_SETTINGS_KEY,
    prev: current,
    op: { kind: "upsert", valueJson: { payload: next, updated_at: next.updatedAt } },
    nowIso: next.updatedAt,
  });
  if (!written.ok) {
    return written.error === "table_missing" ? { ok: false, status: 503, error: "admin_settings_missing" } : written;
  }
  invalidateAdminSettingSharedCache(STARTUP_CONFIG_SETTINGS_KEY);
  return { ok: true, previousValueJson: row?.value_json ?? null };
}
