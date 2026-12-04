/**
 * 관리자 거래 글 수정 — 주제별 칸(meta)·지역 (재감사 v2 D-2 · Owner 2026-12-02 승인).
 *
 * 칸 정의는 고객 글쓰기와 같은 단일 정의만 쓴다:
 * - 주제 → 칸 구성: `resolveTradeComposition` (category_settings.field_composition, 없으면 제품 기본 구성)
 * - 칸 종류·저장 키: `TRADE_FIELD_LIBRARY` (`metaKeysForCompositionFieldId`)
 * - 선택지: `getTradeOptionCatalog` · 칸 이름: `tradeFieldAdminLabel`
 * 여기서 새 칸 이름을 만들지 않는다.
 */
import { pickByLanguage } from "@/lib/i18n/pick-by-language";
import { TRADE_FIELD_LIBRARY } from "@/lib/trade/category-form/field-library";
import { metaKeysForCompositionFieldId } from "@/lib/trade/category-form/filter-persist-meta-by-composition";
import { compositionFieldsForSurface } from "@/lib/trade/category-form/resolve-composition";
import { readFieldValueFromBags, writeFieldValueToMeta } from "@/lib/trade/category-form/field-value-bridge";
import { tradeFieldAdminLabel } from "@/lib/trade/category-form/field-admin-labels";
import { JOBS_WRITE_CONDITIONAL_META_KEYS } from "@/lib/trade/category-form/trade-write-owned-meta-keys";
import { getTradeLguCityDef, resolveTradeLguCityFromInternal } from "@/lib/trade/location/trade-lgu-city-rollup";
import { REGIONS } from "@/lib/products/regions-data";
import {
  resolveCanonicalToLegacyProductAlias,
  resolveTradeLguUrlTokenToCanonical,
} from "@/lib/trade/location/national/legacy-product-alias-canonical";
import type {
  ResolvedTradeComposition,
  TradeFieldDefinition,
} from "@/lib/trade/category-form/types";
import { getTradeOptionCatalog } from "@/lib/trade/category-form/option-catalogs";
import {
  HIRE_GENDER_OPTIONS,
  HIRE_WEEKDAY_OPTIONS,
  JOB_SEEKER_LANGUAGE_OPTIONS,
  JOB_SEEKER_START_OPTIONS,
  JOB_SEEKER_TIME_SLOT_OPTIONS,
  JOB_SEEKER_VISA_OPTIONS,
  PAY_TYPE_LABELS,
} from "@/lib/jobs/form-options";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";

/** 지역 칸(region·city·trade_lgu_id) 최대 길이 */
export const ADMIN_TRADE_LOCATION_MAX_LENGTH = 80;
/** 주제별 칸 문자열 최대 길이 */
export const ADMIN_TRADE_META_VALUE_MAX_LENGTH = 2000;
export const ADMIN_TRADE_LOCATION_KEYS = ["region", "city", "trade_lgu_id"] as const;
export type AdminTradeLocationKey = (typeof ADMIN_TRADE_LOCATION_KEYS)[number];

export type AdminTradeEditWidget = "text" | "textarea" | "money" | "number" | "year" | "select" | "boolean";

export type AdminTradeEditField = {
  /** Field Library id */
  id: string;
  /** 저장 키 (posts.meta) */
  metaKey: string;
  widget: AdminTradeEditWidget;
  optionCatalogId?: string;
  definition: TradeFieldDefinition;
};

const EDITABLE_WIDGETS = new Set<string>(["text", "textarea", "money", "number", "year", "select", "boolean"]);

function primaryMetaKey(def: TradeFieldDefinition): string | null {
  const s = def.storage;
  if (s.kind === "meta") return s.key;
  if (s.kind === "combined_meta") return s.writeKey;
  if (s.kind === "meta_or_column") return s.metaKey;
  return null;
}

/**
 * 관리자 수정 화면에 그릴 주제별 칸 — 고객 수정 화면(edit 표면)에 있는 meta 칸.
 * 같은 저장 키를 쓰는 칸(중고차 제조사·모델 → car_model)은 1칸만.
 * 거래 희망 장소(meet_spot, 지도)는 화면에 그리지 않는다(서버 허용 키에는 남음).
 */
export function adminTradeEditMetaFields(composition: ResolvedTradeComposition | null): AdminTradeEditField[] {
  if (!composition) return [];
  const out: AdminTradeEditField[] = [];
  const seen = new Set<string>();
  for (const f of compositionFieldsForSurface(composition, "edit")) {
    const def = f.definition;
    if (!EDITABLE_WIDGETS.has(def.widget)) continue;
    const metaKey = primaryMetaKey(def);
    if (!metaKey || seen.has(metaKey)) continue;
    seen.add(metaKey);
    /** 제조사+모델 합친 칸은 고객 저장값이 자유 문자열 — 선택 상자 대신 글 입력 */
    const widget: AdminTradeEditWidget =
      def.storage.kind === "combined_meta" ? "text" : (def.widget as AdminTradeEditWidget);
    out.push({
      id: f.id,
      metaKey,
      widget,
      optionCatalogId: widget === "select" ? def.optionCatalogId : undefined,
      definition: def,
    });
  }
  return out;
}

/** 서버 허용 meta 키 — 주제 구성의 edit 칸이 읽고 쓰는 키 전부 (옛 키 포함) */
export function adminTradeAllowedMetaKeys(composition: ResolvedTradeComposition | null): Set<string> {
  const keys = new Set<string>();
  if (!composition) return keys;
  for (const f of compositionFieldsForSurface(composition, "edit")) {
    for (const k of metaKeysForCompositionFieldId(f.id)) keys.add(k);
  }
  return keys;
}

/**
 * 지우기만 가능한 meta 키 — 추가 감사 F4 (2026-12-02).
 * - 일자리 확장 폼이 조건부로만 넣는 키(`JOBS_WRITE_CONDITIONAL_META_KEYS`): 칸 정의(Field Library)에 없어 값 수정 칸을 만들 수 없다.
 *   운영 일자리 글이 실제로 가진 키(12-02 조회: hire_* · seek_* · seeker_*). 관리자는 보고 지울 수 있다.
 * - 거래 희망 장소(`trade_meet_spot`, 지도 값): 관리자 화면에 지도 입력이 없어 지우기만.
 * 값을 넣는 요청은 거부한다(지우기 = null 만).
 */
export function adminTradeClearOnlyMetaKeys(composition: ResolvedTradeComposition | null): Set<string> {
  const keys = new Set<string>();
  if (!composition) return keys;
  if (composition.profileId === "jobs") {
    for (const k of JOBS_WRITE_CONDITIONAL_META_KEYS) keys.add(k);
    // 일자리 글도 거래 희망 장소 값을 가진다(구직 「이동 가능 지역」) — 일자리 칸 구성에는 그 칸이 없다
    keys.add(ADMIN_TRADE_MEET_SPOT_KEY);
  }
  for (const f of compositionFieldsForSurface(composition, "edit")) {
    if (f.definition.widget !== "meet_spot") continue;
    for (const k of metaKeysForCompositionFieldId(f.id)) keys.add(k);
  }
  return keys;
}

/**
 * 지우기만 가능한 일자리 조건부 키 → 화면 이름 키 (고객 일자리 상세 `JobsExtendedDetailExtras` 와 같은 문구를 우선 쓴다).
 * 영어 키 이름을 화면에 내보내지 않는다.
 */
export const ADMIN_TRADE_JOBS_CLEAR_ONLY_LABEL_KEYS: Readonly<Record<string, string>> = {
  seek_time_slots: "ui_jobs_row_available_time",
  seeker_languages: "ui_jobs_row_languages_available",
  seeker_visa: "ui_jobs_row_visa_status",
  seeker_start: "ui_jobs_row_start_availability",
  seeker_start_date: "admin_trade_v2_e_key_seeker_start_date",
  hire_time_negotiable: "admin_trade_v2_e_key_hire_time_negotiable",
  hire_work_time_slots: "ui_jobs_row_work_hours",
  hire_pay_negotiable: "admin_trade_v2_e_key_hire_pay_negotiable",
  hire_work_days_discuss: "admin_trade_v2_e_key_hire_work_days_discuss",
  hire_week_days_pipe: "ui_jobs_row_work_days",
  hire_gender: "admin_trade_v2_e_key_hire_gender",
  hire_age_note: "admin_trade_v2_e_key_hire_age_note",
  hire_meal: "ui_jobs_row_meal",
  hire_housing: "ui_jobs_row_housing",
  hire_visa_note: "ui_jobs_row_visa_note",
  hire_languages: "ui_jobs_row_languages_required",
  hire_headcount: "ui_jobs_row_headcount",
};

export const ADMIN_TRADE_MEET_SPOT_KEY = "trade_meet_spot";

/** 화면 이름 키 — 일자리 조건부 키, 일자리 글의 거래 희망 장소(= 고객 상세 「이동 가능 지역」). 그 밖은 null(칸 정의 이름) */
export function adminTradeMetaLabelKeyFor(key: string, profileId: string | null | undefined): string | null {
  if (key === ADMIN_TRADE_MEET_SPOT_KEY) return profileId === "jobs" ? "ui_jobs_row_mobility_region" : null;
  return ADMIN_TRADE_JOBS_CLEAR_ONLY_LABEL_KEYS[key] ?? null;
}

/** 지우기만 가능한 칸의 지금 값 → 한 줄 글 (예·아니오는 화면 문구 키를 돌려준다) */
export function adminTradeClearOnlyValueText(
  value: unknown
): { kind: "text"; text: string } | { kind: "bool"; value: boolean } | null {
  if (value == null) return null;
  if (typeof value === "boolean") return { kind: "bool", value };
  if (typeof value === "number") return Number.isFinite(value) ? { kind: "text", text: String(value) } : null;
  if (typeof value === "string") {
    const t = value.trim();
    return t ? { kind: "text", text: t.split("|").map((x) => x.trim()).filter(Boolean).join(", ") } : null;
  }
  if (Array.isArray(value)) {
    const parts = value.map((x) => (x == null ? "" : String(x).trim())).filter(Boolean);
    return parts.length ? { kind: "text", text: parts.join(", ") } : null;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const line = [o.display_line, o.displayLine, o.name, o.address].find((x) => typeof x === "string" && x.trim());
    return { kind: "text", text: typeof line === "string" ? line.trim().replace(/\r?\n/g, " · ") : "—" };
  }
  return { kind: "text", text: String(value) };
}

/** meta 키 → 칸 이름 (Field Library 기준, 모르는 키는 그대로) */
export function adminTradeMetaKeyLabel(key: string, lang: "ko" | "en"): string {
  for (const id of Object.keys(TRADE_FIELD_LIBRARY)) {
    if (metaKeysForCompositionFieldId(id).includes(key)) return tradeFieldAdminLabel(id, lang);
  }
  return key;
}

export type AdminTradeEditValues = Record<string, string | boolean>;

/** 글의 현재 값 → 칸 값 (고객 수정 화면과 같은 읽기 `readFieldValueFromBags`) */
export function readAdminTradeEditValues(
  fields: readonly AdminTradeEditField[],
  meta: unknown,
  post: Record<string, unknown>
): AdminTradeEditValues {
  const bag = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {};
  const out: AdminTradeEditValues = {};
  for (const f of fields) out[f.id] = readFieldValueFromBags(f.definition, { meta: bag, post });
  return out;
}

/**
 * 바뀐 칸만 meta 패치로 — 안 바뀐 칸은 보내지 않는다. 비운 칸은 null(= 키 삭제, DB 함수 계약).
 * 바뀐 칸이 없으면 null.
 */
export function buildAdminTradeEditMetaPatch(
  fields: readonly AdminTradeEditField[],
  initial: AdminTradeEditValues,
  current: AdminTradeEditValues
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const f of changedAdminTradeEditFields(fields, initial, current)) {
    // 고객 글쓰기와 같은 저장 함수 — 금액 칸은 쉼표를 지우고 숫자로, 체크를 끄면 키 삭제(재감사 D-2 보완)
    const written = writeFieldValueToMeta(f.definition, current[f.id] ?? "", {});
    out[f.metaKey] = f.metaKey in written ? written[f.metaKey] : null;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 칸 값이 바뀐 것만 (체크 칸 = true 여부, 글 칸 = 앞뒤 공백 뺀 글자) */
function changedAdminTradeEditFields(
  fields: readonly AdminTradeEditField[],
  initial: AdminTradeEditValues,
  current: AdminTradeEditValues
): AdminTradeEditField[] {
  return fields.filter((f) => {
    if (f.widget === "boolean") return (current[f.id] === true) !== (initial[f.id] === true);
    const a = typeof current[f.id] === "string" ? String(current[f.id]).trim() : "";
    const b = typeof initial[f.id] === "string" ? String(initial[f.id]).trim() : "";
    return a !== b;
  });
}

/** meta 와 같은 값을 담는 posts 열(급여 종류·급여·가격) — 열을 읽는 목록·상세와 어긋나지 않게 같이 바꾼다 */
export const ADMIN_TRADE_META_COLUMN_KEYS = ["pay_type", "pay_amount", "price"] as const;

export function buildAdminTradeEditColumnPatch(
  fields: readonly AdminTradeEditField[],
  initial: AdminTradeEditValues,
  current: AdminTradeEditValues
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of changedAdminTradeEditFields(fields, initial, current)) {
    const st = f.definition.storage;
    if (st.kind !== "meta_or_column") continue;
    if (!(ADMIN_TRADE_META_COLUMN_KEYS as readonly string[]).includes(st.column)) continue;
    const written = writeFieldValueToMeta(f.definition, current[f.id] ?? "", {});
    const v = written[st.metaKey];
    if (st.column === "pay_type") out.pay_type = typeof v === "string" && v ? v : null;
    else out[st.column] = adminTradeNumberOrNull(v);
  }
  return out;
}

/** 숫자 칸 값 → 숫자 (「0」·「15,000」 포함), 숫자가 아니면 null */
export function adminTradeNumberOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** 가격 열(posts.price)을 같이 쓰는 주제 칸(렌터카 일일 요금 · 환전 금액 등) — 없으면 null */
export function adminTradePriceBackedField(fields: readonly AdminTradeEditField[]): AdminTradeEditField | null {
  return (
    fields.find((f) => f.definition.storage.kind === "meta_or_column" && f.definition.storage.column === "price") ?? null
  );
}

/**
 * 위쪽 가격 입력과 가격 칸을 하나로 맞춘다 (고객 글쓰기는 두 곳에 같은 값을 넣는다 — 재감사 보완).
 * · 위쪽 가격만 바꿈 → 그 칸 meta 도 같은 값 · 칸만 바꿈 → 가격 열도 같은 값(열 패치) · 둘 다 다르게 바꿈 → 충돌(저장 막음)
 */
export function syncAdminTradePriceBackedPatch(
  fields: readonly AdminTradeEditField[],
  initial: AdminTradeEditValues,
  current: AdminTradeEditValues,
  patch: Record<string, unknown>
): { conflict: boolean } {
  const pf = adminTradePriceBackedField(fields);
  if (!pf) return { conflict: false };
  const fieldChanged = String(current[pf.id] ?? "").trim() !== String(initial[pf.id] ?? "").trim();
  const mainChanged = "price" in patch;
  if (fieldChanged && mainChanged) {
    return { conflict: adminTradeNumberOrNull(current[pf.id]) !== (patch.price as number | null) };
  }
  if (mainChanged) {
    const meta = (patch.meta && typeof patch.meta === "object" ? (patch.meta as Record<string, unknown>) : {}) ?? {};
    patch.meta = { ...meta, [pf.metaKey]: patch.price ?? null };
  }
  return { conflict: false };
}

export type AdminTradeLocationValues = Record<AdminTradeLocationKey, string>;

/** 바뀐 지역 칸만 — 비우면 null */
export function buildAdminTradeLocationPatch(
  initial: AdminTradeLocationValues,
  current: AdminTradeLocationValues
): Partial<Record<AdminTradeLocationKey, string | null>> {
  const out: Partial<Record<AdminTradeLocationKey, string | null>> = {};
  for (const k of ADMIN_TRADE_LOCATION_KEYS) {
    const a = (current[k] ?? "").trim();
    if (a === (initial[k] ?? "").trim()) continue;
    out[k] = a === "" ? null : a;
  }
  return out;
}

export type AdminTradeEditPatchCheck =
  | { ok: true }
  | { ok: false; error: "invalid_location" | "invalid_meta" | "invalid_meta_key" | "invalid_meta_value" | "invalid_pay" | "location_mismatch"; key?: string };

/** 지역 칸: 문자열(≤80) 또는 null(비우기) */
export function checkAdminTradeLocationPatch(patch: Record<string, unknown>): AdminTradeEditPatchCheck {
  for (const k of ADMIN_TRADE_LOCATION_KEYS) {
    if (!(k in patch)) continue;
    const v = patch[k];
    if (v === null) continue;
    if (typeof v !== "string" || v.length > ADMIN_TRADE_LOCATION_MAX_LENGTH) {
      return { ok: false, error: "invalid_location", key: k };
    }
  }
  return { ok: true };
}

/**
 * 지역·동네 → 시·군(LGU) — 앱 목록 지역 계산과 같은 표(`trade-lgu-city-rollup`). 표에 없으면 null.
 * 추가 감사 F5 (2026-12-02): 운영 거래글 222건 중 표로 계산되는 216건은 모두 저장된 시·군과 같았다(나머지 6건은 옛 자유 입력).
 */
export function adminTradeLguForRegionCity(region: string | null | undefined, city: string | null | undefined): string | null {
  const def = resolveTradeLguCityFromInternal(region, city);
  return def ? resolveTradeLguUrlTokenToCanonical(def.id) : null;
}

/** 저장 뒤 값이 서로 맞는지 — 지역·동네가 표로 시·군을 정하면 저장할 시·군과 같아야 한다 */
export function checkAdminTradeLocationConsistency(final: AdminTradeLocationValues): AdminTradeEditPatchCheck {
  const lgu = (final.trade_lgu_id ?? "").trim();
  const expected = adminTradeLguForRegionCity(final.region, final.city);
  if (expected && expected !== lgu) {
    return { ok: false, error: "location_mismatch", key: "trade_lgu_id" };
  }
  // 동네 없이 지역만 바꾼 경우 — 시·군이 표에 있는데 그 지역 소속이 아니면 막는다 (예: Cebu 로 바꾸고 시·군은 Makati 그대로)
  const region = (final.region ?? "").trim();
  if (!expected && region && lgu && REGIONS.some((r) => r.id === region)) {
    const alias = resolveCanonicalToLegacyProductAlias(lgu);
    const def = alias ? getTradeLguCityDef(alias) : null;
    if (def && !def.members.some((m) => m.regionId === region)) {
      return { ok: false, error: "location_mismatch", key: "trade_lgu_id" };
    }
  }
  return { ok: true };
}

/** 급여 종류(글 40자 이하)·급여(0 이상 숫자) 열 — 비우기는 null */
export function checkAdminTradePayColumnsPatch(patch: Record<string, unknown>): AdminTradeEditPatchCheck {
  if ("pay_type" in patch && patch.pay_type !== null && (typeof patch.pay_type !== "string" || patch.pay_type.length > 40)) {
    return { ok: false, error: "invalid_pay", key: "pay_type" };
  }
  if (
    "pay_amount" in patch &&
    patch.pay_amount !== null &&
    (typeof patch.pay_amount !== "number" || !Number.isFinite(patch.pay_amount) || patch.pay_amount < 0)
  ) {
    return { ok: false, error: "invalid_pay", key: "pay_amount" };
  }
  return { ok: true };
}

/**
 * meta 패치 검사 — 값을 넣는 키는 수정 뒤 주제(`allowedNext`)의 칸이어야 하고,
 * 지우는 키(null)는 지금 주제 또는 수정 뒤 주제의 칸이면 된다(주제를 바꿀 때 옛 칸 정리).
 */
export function checkAdminTradeMetaPatch(
  meta: unknown,
  allowedNext: ReadonlySet<string>,
  allowedCurrent: ReadonlySet<string>,
  /** 지우기(null)만 받는 키 — `adminTradeClearOnlyMetaKeys` (지금 주제 + 바뀌는 주제) */
  clearOnly: ReadonlySet<string> = new Set()
): AdminTradeEditPatchCheck {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return { ok: false, error: "invalid_meta" };
  for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
    if (v === null) {
      if (!allowedNext.has(k) && !allowedCurrent.has(k) && !clearOnly.has(k)) return { ok: false, error: "invalid_meta_key", key: k };
      continue;
    }
    if (clearOnly.has(k)) return { ok: false, error: "invalid_meta_value", key: k };
    if (!allowedNext.has(k)) return { ok: false, error: "invalid_meta_key", key: k };
    const def = Object.values(TRADE_FIELD_LIBRARY).find((d) => metaKeysForCompositionFieldId(d.id).includes(k));
    if (def?.widget === "meet_spot") {
      if (typeof v !== "object" || Array.isArray(v)) return { ok: false, error: "invalid_meta_value", key: k };
      continue;
    }
    const okType =
      typeof v === "boolean" ||
      (typeof v === "number" && Number.isFinite(v)) ||
      (typeof v === "string" && v.length <= ADMIN_TRADE_META_VALUE_MAX_LENGTH);
    if (!okType) return { ok: false, error: "invalid_meta_value", key: k };
  }
  return { ok: true };
}

/* ───────── 최종 감사 E5 · D12 — 수정 API 입력 검사 · 주제 변경 ───────── */

export type AdminTradeScalarPatchCheck =
  | { ok: true }
  | {
      ok: false;
      error: "invalid_price" | "invalid_boolean" | "invalid_category" | "title_required" | "invalid_images" | "invalid_field";
      key: string;
    };

/**
 * 가격·체크·주제·제목·사진 칸 형식 — 틀리면 DB 형 변환 오류(500) 대신 400 (최종 감사 E5).
 * 가격은 0 이상 숫자 또는 null(비우기), 체크 칸은 true/false, 주제는 uuid.
 */
export function checkAdminTradeScalarPatch(patch: Record<string, unknown>): AdminTradeScalarPatchCheck {
  if ("price" in patch) {
    const v = patch.price;
    if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) return { ok: false, error: "invalid_price", key: "price" };
  }
  for (const k of ["is_price_offer", "is_free_share"] as const) {
    if (k in patch && typeof patch[k] !== "boolean") return { ok: false, error: "invalid_boolean", key: k };
  }
  if ("trade_category_id" in patch && (typeof patch.trade_category_id !== "string" || !communityAdminUuidOrNull(patch.trade_category_id))) {
    return { ok: false, error: "invalid_category", key: "trade_category_id" };
  }
  if ("title" in patch && typeof patch.title !== "string") return { ok: false, error: "title_required", key: "title" };
  if ("content" in patch && patch.content !== null && typeof patch.content !== "string") {
    return { ok: false, error: "invalid_field", key: "content" };
  }
  if ("thumbnail_url" in patch && patch.thumbnail_url !== null && typeof patch.thumbnail_url !== "string") {
    return { ok: false, error: "invalid_field", key: "thumbnail_url" };
  }
  if ("images" in patch && (!Array.isArray(patch.images) || patch.images.some((x) => typeof x !== "string"))) {
    return { ok: false, error: "invalid_images", key: "images" };
  }
  return { ok: true };
}

/** 주제 칸 구성 → 거래 종류 (`posts.trade_type`) — 일자리 구성이면 job, 그 밖은 product (앱 일자리 목록 기준) */
export function adminTradeTradeTypeForComposition(composition: ResolvedTradeComposition | null): "job" | "product" {
  return composition?.profileId === "jobs" ? "job" : "product";
}

/**
 * 주제를 바꿀 때 지울 칸 — 지금 글에 값이 있고, 옛 주제에서는 쓰던 칸인데 새 주제에는 없는 키 → null (최종 감사 D12).
 * 옛 주제에도 없던 키(통화 등)는 건드리지 않는다.
 */
export function adminTradeStaleMetaClears(
  currentMeta: unknown,
  currentComposition: ResolvedTradeComposition | null,
  nextComposition: ResolvedTradeComposition | null
): Record<string, null> {
  const meta = currentMeta && typeof currentMeta === "object" && !Array.isArray(currentMeta) ? (currentMeta as Record<string, unknown>) : {};
  const oldKeys = new Set([...adminTradeAllowedMetaKeys(currentComposition), ...adminTradeClearOnlyMetaKeys(currentComposition)]);
  const newKeys = new Set([...adminTradeAllowedMetaKeys(nextComposition), ...adminTradeClearOnlyMetaKeys(nextComposition)]);
  const out: Record<string, null> = {};
  for (const k of Object.keys(meta)) {
    if (meta[k] == null) continue;
    if (oldKeys.has(k) && !newKeys.has(k)) out[k] = null;
  }
  return out;
}

/* ───────── 최종 감사 E1 · E2 — 저장 값 → 화면 글 (영어 코드 노출 금지) ───────── */

type AdminTradeJobOption = { readonly value: string; readonly labelKey: MessageKey };

/** 일자리 조건부 칸의 선택지 표 — 고객 일자리 상세(`JobsExtendedDetailExtras`·`job-detail-format`)와 같은 표 */
const ADMIN_TRADE_JOB_OPTION_SETS: Readonly<Record<string, readonly AdminTradeJobOption[]>> = {
  seek_time_slots: JOB_SEEKER_TIME_SLOT_OPTIONS,
  hire_work_time_slots: JOB_SEEKER_TIME_SLOT_OPTIONS,
  seeker_languages: JOB_SEEKER_LANGUAGE_OPTIONS,
  hire_languages: JOB_SEEKER_LANGUAGE_OPTIONS,
  seeker_visa: JOB_SEEKER_VISA_OPTIONS,
  seeker_start: JOB_SEEKER_START_OPTIONS,
  hire_week_days_pipe: HIRE_WEEKDAY_OPTIONS,
  hire_gender: HIRE_GENDER_OPTIONS,
};

/** 칸 정의(Field Library)의 선택 칸이면 그 선택지 표 id */
function selectCatalogIdForMetaKey(key: string): string | undefined {
  for (const def of Object.values(TRADE_FIELD_LIBRARY)) {
    if (def.widget !== "select") continue;
    if (metaKeysForCompositionFieldId(def.id).includes(key)) return def.optionCatalogId;
  }
  return undefined;
}

function splitTokens(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((x) => (x == null ? "" : String(x).trim())).filter(Boolean);
  if (typeof value === "string") return value.split("|").map((x) => x.trim()).filter(Boolean);
  if (typeof value === "number" && Number.isFinite(value)) return [String(value)];
  return [];
}

/**
 * 저장된 칸 값 → 화면 한 줄 — 일자리 선택지(morning·mon·male·tl …)·칸 정의 선택지는 이름으로,
 * 예·아니오는 문구로, 장소(지도 값)는 표시 주소(display_line)로. 값이 없으면 null.
 */
export function adminTradeMetaValueDisplay(key: string, value: unknown, lang: "ko" | "en"): string | null {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") return translate(lang, value ? "ui_jobs_value_yes" : "ui_jobs_value_no");
  if (typeof value === "object" && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    const line = [o.display_line, o.displayLine, o.name, o.address].find((x) => typeof x === "string" && x.trim());
    return typeof line === "string" ? line.trim().replace(/\r?\n/g, " · ") : "—";
  }
  const jobSet = ADMIN_TRADE_JOB_OPTION_SETS[key];
  if (jobSet) {
    const parts = splitTokens(value).map((tok) => {
      const opt = jobSet.find((o) => o.value === tok);
      return opt ? translate(lang, opt.labelKey) : tok;
    });
    return parts.length ? parts.join(", ") : null;
  }
  if (key === "pay_type" && typeof value === "string" && PAY_TYPE_LABELS[value]) return translate(lang, PAY_TYPE_LABELS[value]);
  const catalog = getTradeOptionCatalog(selectCatalogIdForMetaKey(key));
  if (catalog.length > 0 && (typeof value === "string" || typeof value === "number")) {
    const hit = catalog.find((o) => o.value === String(value));
    if (hit) return pickByLanguage(lang, hit.labelKo, hit.labelEn);
  }
  const text = adminTradeClearOnlyValueText(value);
  return text && text.kind === "text" ? text.text : null;
}

/** 시·군 id → 이름 (앱 목록 지역 표). 표에 없으면 null */
export function adminTradeLguDisplayName(lguId: string | null | undefined): string | null {
  const id = String(lguId ?? "").trim();
  if (!id) return null;
  const alias = resolveCanonicalToLegacyProductAlias(id);
  const def = getTradeLguCityDef(alias ?? id);
  return def && def.displayName !== (alias ?? id) ? def.displayName : null;
}

/** 지역 id → 이름 · 동네 id → 이름 (고객 글쓰기 지역 표 `REGIONS`). 표에 없으면 null */
export function adminTradeRegionDisplayName(regionId: string | null | undefined): string | null {
  return REGIONS.find((r) => r.id === regionId)?.name ?? null;
}
export function adminTradeCityDisplayName(regionId: string | null | undefined, cityId: string | null | undefined): string | null {
  const region = REGIONS.find((r) => r.id === regionId);
  const inRegion = region?.cities.find((c) => c.id === cityId);
  if (inRegion) return inRegion.name;
  for (const r of REGIONS) {
    const c = r.cities.find((x) => x.id === cityId);
    if (c) return c.name;
  }
  return null;
}
