/**
 * 어드민 감사 5단계 SY2 (2026-12-03) — 앱 설정 PUT(`/api/admin/app-settings`) 의 키별 형식 검사.
 * 클라이언트·서버 공용 순수 함수. 통째 교체(`bundle`)는 없다 — 바뀐 칸(`settings`)만 받는다.
 *
 * 범위 값은 이미 코드에 있는 정의만 쓴다(새 값을 만들지 않는다):
 * - 통화·숫자 형식 = 어드민 선택지(`DEFAULT_CURRENCY_OPTIONS`·`DEFAULT_LOCALE_OPTIONS`)
 * - 거래 반경 = `trade-radius-options.ts` 정규화 결과와 같아야 함(1~500km·최대 6개·오름차순·중복 없음)
 * - 그 밖의 숫자 = 0 이상 정수 · 상품 사진 수 = 1 이상(입력칸 min=1)
 */
import type { AppSettings } from "@/lib/types/admin-settings";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_CURRENCY_OPTIONS,
  DEFAULT_LOCALE_OPTIONS,
} from "@/lib/admin-settings/admin-settings-utils";
import { normalizeTradeRadiusOptionsKm } from "@/lib/trade/location/trade-radius-options";

export const APP_SETTINGS_INVALID_SETTING = "invalid_setting" as const;
export const APP_SETTINGS_UNKNOWN_SETTING = "unknown_setting" as const;
export const APP_SETTINGS_EMPTY_PATCH = "empty_settings" as const;

type Check = (v: unknown) => boolean;

const isBool: Check = (v) => typeof v === "boolean";
const isText = (max: number): Check => (v) => typeof v === "string" && v.length <= max;
const isInt = (min: number): Check => (v) => typeof v === "number" && Number.isInteger(v) && v >= min;

const CURRENCIES = new Set(DEFAULT_CURRENCY_OPTIONS.map((o) => o.value));
const LOCALES = new Set(DEFAULT_LOCALE_OPTIONS.map((o) => o.value));

function isTradeRadiusOptions(v: unknown): boolean {
  if (!Array.isArray(v) || v.length === 0) return false;
  if (!v.every((n) => typeof n === "number" && Number.isInteger(n))) return false;
  const norm = normalizeTradeRadiusOptionsKm(v);
  return norm.length === v.length && norm.every((n, i) => n === v[i]);
}

/** updatedAt 은 서버가 정한다 — 화면이 보내도 무시(검사 대상 아님). */
const CHECKS: Record<Exclude<keyof AppSettings, "updatedAt">, Check> = {
  siteName: isText(100),
  defaultCurrency: (v) => typeof v === "string" && CURRENCIES.has(v),
  defaultLocale: (v) => typeof v === "string" && LOCALES.has(v),
  /** 옛 알람 MP3(Data URL) — 화면에서 뺀 칸이지만 저장값 호환 */
  alarmSoundDataUrl: isText(2_000_000),
  productAutoExpireDays: isInt(0),
  maxProductImages: isInt(1),
  allowPriceOffer: isBool,
  allowProductBoost: isBool,
  boostCooldownHours: isInt(0),
  chatEnabled: isBool,
  allowChatAfterSold: isBool,
  maxMessageLength: isInt(1),
  reportEnabled: isBool,
  maxReportsPerTarget: isInt(0),
  regionMultiSelectEnabled: isBool,
  maxSavedRegions: isInt(0),
  homeRadiusKm: isInt(0),
  tradeRadiusOptionsKm: isTradeRadiusOptions,
  tradeDefaultRadiusKm: (v) => v === null || isInt(1)(v),
};

export type AppSettingsPatchValidation =
  | { ok: true; patch: Partial<AppSettings> }
  | { ok: false; error: string; key?: string };

/** 바뀐 칸 검사 — 모르는 키·형식 틀림은 400 (잘라 맞추기·반올림 없음). */
export function validateAppSettingsPatch(raw: unknown): AppSettingsPatchValidation {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: APP_SETTINGS_INVALID_SETTING };
  }
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === "updatedAt") continue;
    if (!Object.prototype.hasOwnProperty.call(CHECKS, key)) {
      return { ok: false, error: APP_SETTINGS_UNKNOWN_SETTING, key };
    }
    const check = CHECKS[key as keyof typeof CHECKS];
    if (!check(value)) return { ok: false, error: APP_SETTINGS_INVALID_SETTING, key };
    patch[key] = value;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: APP_SETTINGS_EMPTY_PATCH };
  return { ok: true, patch: patch as Partial<AppSettings> };
}

/** 화면 → 서버: 기준값과 다른 칸만 (배열은 값 비교). */
export function diffAppSettings(
  base: Partial<AppSettings>,
  next: Partial<AppSettings>,
  keys: readonly (keyof AppSettings)[]
): Partial<AppSettings> {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (k === "updatedAt" || next[k] === undefined) continue;
    const a = base[k] ?? DEFAULT_APP_SETTINGS[k];
    if (JSON.stringify(a) !== JSON.stringify(next[k])) out[k] = next[k];
  }
  return out as Partial<AppSettings>;
}
