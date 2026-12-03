import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppSettings, SettingChangeLog } from "@/lib/types/admin-settings";
import { APP_SETTINGS_BUNDLE_KEY } from "@/lib/admin-settings/app-settings-keys";
import { DEFAULT_APP_SETTINGS } from "@/lib/admin-settings/admin-settings-utils";
import {
  invalidateAdminSettingSharedCache,
  readAdminSettingShared,
} from "@/lib/admin-settings/admin-setting-shared-cache.server";
import {
  adminSettingVersionsFromRows,
  casWriteAdminSetting,
  type AdminSettingVersionToken,
} from "@/lib/admin/concurrency/admin-settings-cas";

export type AppSettingsBundleV1 = {
  version: 1;
  settings: AppSettings;
  changeLogs: SettingChangeLog[];
};

const MAX_LOGS = 300;

function isMissingAdminSettings(err: { message?: string; code?: string }): boolean {
  const m = (err.message ?? "").toLowerCase();
  return err.code === "42P01" || (m.includes("relation") && m.includes("admin_settings"));
}

function parseBundle(raw: unknown): AppSettingsBundleV1 | null {
  if (raw == null || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.version !== 1 || o.settings == null || typeof o.settings !== "object") return null;
  return {
    version: 1,
    settings: o.settings as AppSettings,
    changeLogs: Array.isArray(o.changeLogs) ? (o.changeLogs as SettingChangeLog[]) : [],
  };
}

export function createDefaultAppSettingsBundle(): AppSettingsBundleV1 {
  return {
    version: 1,
    settings: { ...DEFAULT_APP_SETTINGS, updatedAt: new Date().toISOString() },
    changeLogs: [],
  };
}

type AppSettingsBundleLoad =
  | { ok: true; bundle: AppSettingsBundleV1; source: "db" | "default" }
  | { ok: false; reason: "missing_table" | "error"; message?: string };

function interpretBundleRead(
  data: { value_json?: unknown } | null,
  error: { message?: string; code?: string } | null
): AppSettingsBundleLoad {
  if (error) {
    if (isMissingAdminSettings(error)) return { ok: false, reason: "missing_table", message: error.message };
    return { ok: false, reason: "error", message: error.message };
  }

  const v = data?.value_json;
  const inner =
    v && typeof v === "object" && "payload" in (v as object) ? (v as { payload?: unknown }).payload : v;
  const parsed = parseBundle(inner);
  if (!parsed) return { ok: true, bundle: createDefaultAppSettingsBundle(), source: "default" };
  return { ok: true, bundle: parsed, source: "db" };
}

/** 캐시 없이 — 관리자 편집·저장 직전 비교 */
export async function loadAppSettingsBundleFromDb(sb: SupabaseClient): Promise<AppSettingsBundleLoad> {
  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json")
    .eq("key", APP_SETTINGS_BUNDLE_KEY)
    .maybeSingle();
  return interpretBundleRead(data as { value_json?: unknown } | null, error);
}

/**
 * 어드민 감사 5단계 SY3 — 관리자 편집용: 번들 + 저장된 판(`admin_settings.updated_at` 토큰, 행 없음 = null).
 * 기존 조회와 같은 1회 SELECT (열 하나 더).
 */
export async function loadAppSettingsBundleWithVersion(
  sb: SupabaseClient
): Promise<AppSettingsBundleLoad & { version: AdminSettingVersionToken }> {
  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json, updated_at")
    .eq("key", APP_SETTINGS_BUNDLE_KEY)
    .maybeSingle();
  const row = data as { value_json?: unknown; updated_at?: unknown } | null;
  const version = adminSettingVersionsFromRows(
    [APP_SETTINGS_BUNDLE_KEY],
    row ? [{ key: APP_SETTINGS_BUNDLE_KEY, updated_at: row.updated_at }] : []
  )[APP_SETTINGS_BUNDLE_KEY] ?? null;
  return { ...interpretBundleRead(row, error), version };
}

/** 회원 경로 — 인스턴스 공유 캐시(저장 시 즉시 만료). 공유 캐시 실패 시 `sb` 로 직접. */
export async function loadAppSettingsBundleShared(sb: SupabaseClient): Promise<AppSettingsBundleLoad> {
  const { data, error } = await readAdminSettingShared(APP_SETTINGS_BUNDLE_KEY, sb);
  return interpretBundleRead(data, error);
}

export async function saveAppSettingsBundleToDb(
  sb: SupabaseClient,
  bundle: AppSettingsBundleV1
): Promise<{ ok: true } | { ok: false; error: string }> {
  const trimmed: AppSettingsBundleV1 = {
    ...bundle,
    changeLogs: bundle.changeLogs.slice(0, MAX_LOGS),
  };
  const value_json = { payload: trimmed, updated_at: new Date().toISOString() };
  const { error } = await sb.from("admin_settings").upsert(
    { key: APP_SETTINGS_BUNDLE_KEY, value_json, updated_at: new Date().toISOString() },
    { onConflict: "key" }
  );
  if (error) {
    if (isMissingAdminSettings(error)) return { ok: false, error: "admin_settings_missing" };
    return { ok: false, error: error.message };
  }
  invalidateAdminSettingSharedCache(APP_SETTINGS_BUNDLE_KEY);
  return { ok: true };
}

/**
 * 어드민 감사 5단계 SY3 — 판 대조 저장. `prev` = 화면·서버가 읽은 판. 그 사이 다른 저장이 있으면 409 `stale_updated_at`.
 */
export async function saveAppSettingsBundleCas(
  sb: SupabaseClient,
  bundle: AppSettingsBundleV1,
  prev: AdminSettingVersionToken
): Promise<{ ok: true; updatedAt: string | null } | { ok: false; status: 409 | 500 | 503; error: string }> {
  const trimmed: AppSettingsBundleV1 = { ...bundle, changeLogs: bundle.changeLogs.slice(0, MAX_LOGS) };
  const now = new Date().toISOString();
  const r = await casWriteAdminSetting(sb, {
    key: APP_SETTINGS_BUNDLE_KEY,
    prev,
    op: { kind: "upsert", valueJson: { payload: trimmed, updated_at: now } },
    nowIso: now,
  });
  if (!r.ok) return r.error === "table_missing" ? { ok: false, status: 503, error: "admin_settings_missing" } : r;
  invalidateAdminSettingSharedCache(APP_SETTINGS_BUNDLE_KEY);
  return r;
}

export function appendSettingChangeLogs(
  bundle: AppSettingsBundleV1,
  logs: SettingChangeLog[]
): AppSettingsBundleV1 {
  return {
    ...bundle,
    changeLogs: [...logs, ...bundle.changeLogs].slice(0, MAX_LOGS),
  };
}

export function buildSettingChangeLogs(
  before: AppSettings,
  after: Partial<AppSettings>,
  adminId: string,
  adminNickname: string
): SettingChangeLog[] {
  const now = new Date().toISOString();
  const logs: SettingChangeLog[] = [];
  for (const key of Object.keys(after) as (keyof AppSettings)[]) {
    if (key === "updatedAt") continue;
    const oldVal = String(before[key] ?? "");
    const newVal = String(after[key] ?? "");
    if (oldVal === newVal) continue;
    logs.push({
      id: `scl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      key: String(key),
      oldValue: oldVal,
      newValue: newVal,
      adminId,
      adminNickname,
      createdAt: now,
    });
  }
  return logs;
}
