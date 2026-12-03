/**
 * 앱 운영설정 — 클라이언트 메모리 + localStorage 캐시.
 * 영속화는 `app-settings-db` + `/api/admin/app-settings` · 공개 `/api/app-settings`.
 */
import type { AppSettings, SettingChangeLog } from "@/lib/types/admin-settings";
import { isLegacyAppDisplayName, resolveAppDisplayName } from "@/lib/brand/app-display-name";
import { DEFAULT_APP_SETTINGS } from "@/lib/admin-settings/admin-settings-utils";
import { adminSafeErrorCode } from "@/lib/admin/admin-load-failure";

const STORAGE_KEY = "samarket_app_settings_v1";

let current: AppSettings = { ...DEFAULT_APP_SETTINGS };
let changeLogs: SettingChangeLog[] = [];
let hydratedFromServer = false;
/**
 * 어드민 감사 5단계 SY3 — 관리자 화면이 마지막으로 읽은 저장 판(`GET /api/admin/app-settings` 의 `updatedAt`).
 * 저장 때 `expectedUpdatedAt` 으로 보내고, 서버는 다르면 409 `stale_updated_at` (다른 관리자·다른 화면이 먼저 저장).
 * undefined = 아직 서버에서 읽지 않음.
 */
let serverVersion: string | null | undefined;

function normalizeStoredSettings(parsed: Partial<AppSettings>): Partial<AppSettings> {
  if (parsed.defaultCurrency && typeof parsed.defaultCurrency === "string") {
    parsed.defaultCurrency = parsed.defaultCurrency.toUpperCase();
  }
  if (isLegacyAppDisplayName(parsed.siteName)) {
    parsed.siteName = resolveAppDisplayName(parsed.siteName);
  }
  return parsed;
}

function normalizeSettingsInput(settings: Partial<AppSettings>): Partial<AppSettings> {
  return normalizeStoredSettings({ ...settings });
}

function loadFromStorage(): Partial<AppSettings> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const rawParsed = JSON.parse(raw) as Partial<AppSettings>;
    return normalizeStoredSettings({ ...rawParsed });
  } catch {
    return {};
  }
}

function saveToStorage(settings: AppSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

function applySettings(settings: AppSettings): void {
  current = { ...settings };
  saveToStorage(current);
}

if (typeof window !== "undefined") {
  const stored = loadFromStorage();
  if (Object.keys(stored).length > 0) {
    current = { ...DEFAULT_APP_SETTINGS, ...stored };
  }
}

export function getAppSettings(): AppSettings {
  if (typeof window !== "undefined") {
    const stored = loadFromStorage();
    if (Object.keys(stored).length > 0) {
      current = { ...DEFAULT_APP_SETTINGS, ...stored };
    }
  }
  return { ...current };
}

export function importAppSettingsBundle(settings: AppSettings, logs?: SettingChangeLog[]): void {
  applySettings({ ...DEFAULT_APP_SETTINGS, ...settings });
  if (logs) changeLogs = [...logs];
  hydratedFromServer = true;
}

export function setAppSettings(settings: Partial<AppSettings>): AppSettings {
  current = { ...current, ...normalizeSettingsInput(settings), updatedAt: new Date().toISOString() };
  saveToStorage(current);
  return current;
}

export function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
  const nextValue =
    key === "siteName"
      ? (resolveAppDisplayName(String(value ?? "")) as AppSettings[K])
      : value;
  const oldVal = String(current[key] ?? "");
  const newVal = String(nextValue);
  if (oldVal === newVal) return;
  current = { ...current, [key]: nextValue, updatedAt: new Date().toISOString() };
  saveToStorage(current);
}

export function updateSettings(partial: Partial<AppSettings>): void {
  const normalized = normalizeSettingsInput(partial);
  if (typeof normalized.defaultCurrency === "string") {
    normalized.defaultCurrency = normalized.defaultCurrency.toUpperCase();
  }
  current = { ...current, ...normalized, updatedAt: new Date().toISOString() };
  saveToStorage(current);
}

export function resetSettingsSection(keys: (keyof AppSettings)[]): AppSettings {
  const partial: Partial<AppSettings> = {};
  for (const key of keys) {
    const defaultVal = DEFAULT_APP_SETTINGS[key];
    if (defaultVal !== undefined) {
      (partial as Record<string, AppSettings[keyof AppSettings] | undefined>)[key as string] = defaultVal;
    }
  }
  updateSettings(partial);
  return getAppSettings();
}

const PAGE_SIZE_DEFAULT = 30;

export interface GetSettingChangeLogsOptions {
  page?: number;
  pageSize?: number;
}

export interface GetSettingChangeLogsResult {
  logs: SettingChangeLog[];
  total: number;
  totalPages: number;
  page: number;
  pageSize: number;
}

export function getSettingChangeLogs(
  options: number | GetSettingChangeLogsOptions = PAGE_SIZE_DEFAULT
): GetSettingChangeLogsResult | SettingChangeLog[] {
  const opts: GetSettingChangeLogsOptions =
    typeof options === "number" ? { page: 1, pageSize: options } : options;
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.max(1, opts.pageSize ?? PAGE_SIZE_DEFAULT);

  const sorted = [...changeLogs].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = (page - 1) * pageSize;
  const logs = sorted.slice(from, from + pageSize);

  return { logs, total, totalPages, page, pageSize };
}

/** 공개 API에서 최신 설정 동기화 (앱 부트스트랩) */
export async function hydrateAppSettingsFromPublicApi(): Promise<{ ok: boolean }> {
  if (typeof window === "undefined") return { ok: false };
  try {
    const res = await fetch("/api/app-settings", { cache: "no-store" });
    const j = (await res.json()) as { ok?: boolean; settings?: AppSettings };
    if (!res.ok || !j.ok || !j.settings) return { ok: false };
    applySettings({ ...DEFAULT_APP_SETTINGS, ...j.settings });
    hydratedFromServer = true;
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** 관리자 설정 페이지 — 서버 번들 로드 */
export async function loadAppSettingsFromServer(): Promise<{
  ok: boolean;
  source?: "db" | "default";
  error?: string;
  httpStatus?: number;
}> {
  try {
    const res = await fetch("/api/admin/app-settings", { cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      bundle?: { settings: AppSettings; changeLogs?: SettingChangeLog[] };
      source?: "db" | "default";
      updatedAt?: string | null;
      error?: string;
    };
    if (!res.ok || !j.ok || !j.bundle?.settings) {
      return { ok: false, error: adminSafeErrorCode(j.error, "load_failed"), httpStatus: res.status };
    }
    importAppSettingsBundle(j.bundle.settings, j.bundle.changeLogs);
    serverVersion = typeof j.updatedAt === "string" ? j.updatedAt : null;
    return { ok: true, source: j.source };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

/** 관리자 — 설정 저장 + 변경 이력 서버 반영 */
export async function persistAppSettingsToServer(
  partial: Partial<AppSettings>,
  opts: { reason?: string | null } = {}
): Promise<{ ok: boolean; error?: string; httpStatus?: number }> {
  // 저장 실패 시 되돌릴 스냅샷 (R6 — 실패해도 바뀐 값이 화면·캐시에 남던 결함).
  const before = getAppSettings();
  updateSettings(partial);
  try {
    const res = await fetch("/api/admin/app-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      /**
       * 바꾼 칸만 보낸다 — 서버는 저장된 값 위에 덮어쓴다(`mergeSettings`). 어드민 감사 2단계 PM9 (2026-12-03):
       * 전체를 보내면 마켓 › 거래 정책 저장도 시스템 설정 칸이 섞여 settings 권한으로 판정됐다(O-2 거래 = 전원과 충돌).
       * 다른 화면이 바꾼 칸을 옛 값으로 덮어쓰는 일도 줄어든다(감사 SY3 의 일부).
       */
      // SY3 (어드민 감사 5단계): 읽은 판을 함께 보낸다 — 다르면 서버가 409 로 막고 화면이 다시 읽는다
      body: JSON.stringify({
        settings: partial,
        expectedUpdatedAt: serverVersion,
        ...(opts.reason ? { reason: opts.reason } : {}),
      }),
    });
    const j = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      bundle?: { settings: AppSettings; changeLogs?: SettingChangeLog[] };
      updatedAt?: string | null;
      error?: string;
    };
    if (!res.ok || !j.ok) {
      applySettings(before);
      return { ok: false, error: adminSafeErrorCode(j.error, "save_failed"), httpStatus: res.status };
    }
    if (j.bundle?.settings) {
      importAppSettingsBundle(j.bundle.settings, j.bundle.changeLogs);
    }
    if (j.updatedAt !== undefined) serverVersion = j.updatedAt;
    return { ok: true };
  } catch {
    applySettings(before);
    return { ok: false, error: "network_error" };
  }
}

/** 관리자 — 섹션 기본값 복원 (초기화 = dataReset L3 · 사유는 감사 기록 `after.reason`) */
export async function resetAppSettingsSectionOnServer(
  keys: (keyof AppSettings)[],
  reason?: string | null
): Promise<{ ok: boolean; error?: string; httpStatus?: number }> {
  const partial: Partial<AppSettings> = {};
  for (const key of keys) {
    const defaultVal = DEFAULT_APP_SETTINGS[key];
    if (defaultVal !== undefined) {
      (partial as Record<string, AppSettings[keyof AppSettings] | undefined>)[key as string] = defaultVal;
    }
  }
  return persistAppSettingsToServer(partial, { reason });
}

export function isAppSettingsHydratedFromServer(): boolean {
  return hydratedFromServer;
}
