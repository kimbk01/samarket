/**
 * 배달 수수료 감면 — 단일 계약 (Owner 「함께 넣어 진행」 2026-11-30).
 * 설계: docs/audit/delivery-fee-relief-design-2026-11-30.md (v4) · DB: supabase/migrations/20271130120000_store_fee_reliefs.sql
 *
 * - 감면 규칙 = 이름(ko·en) · 무료 | 요율 인하(감면 후 요율) · 대상(전체·업종·세부업종·매장) · [시작, 끝).
 * - 판단 시각 = 부과 시각(조리 시작 · 게시 약관 1.0 제4조). 정산 월도 같은 시각 → 시계 하나.
 * - 금액은 DB 가 부과 순간 한 번 계산해 의무 행에 고정 (정상·부과·감면). 화면·TS 는 계산하지 않는다.
 * - 끝 표시는 모든 화면에서 「끝 − 1초」 (예: 23:59:59) — `formatReliefWindow`.
 *
 * 클라이언트·서버 공용 (서버 전용 모듈 import 금지).
 */
import { formatManilaDateTime } from "@/lib/stores/commission/store-commission-ledger-query";

export type FeeReliefKind = "free" | "rate";
export type FeeReliefScope = "all" | "category" | "topic" | "store";
/** 날짜로 계산 — 저장하지 않는다 */
export type FeeReliefStatus = "scheduled" | "active" | "ended" | "stopped" | "cancelled";

export type FeeReliefRule = {
  id: string;
  nameKo: string;
  nameEn: string;
  kind: FeeReliefKind;
  /** 요율 인하일 때 감면 후 요율(%) — 무료면 null */
  reliefFeePercent: number | null;
  scope: FeeReliefScope;
  categoryId: string | null;
  topicId: string | null;
  storeIds: string[];
  startsAt: string;
  /** 제외 끝 (이 시각부터 감면 아님) */
  endsAt: string;
  isLaunchPromise: boolean;
  reason: string;
  cancelledAt: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type FeeReliefRef = {
  id: string;
  nameKo: string;
  nameEn: string;
  kind: FeeReliefKind;
  reliefFeePercent: number | null;
  scope: FeeReliefScope;
  startsAt: string;
  endsAt: string;
  isLaunchPromise: boolean;
};

export type FeeReliefLogEntry = {
  id: string;
  action: "create" | "change_end" | "stop" | "cancel" | "migrate";
  beforeEndsAt: string | null;
  afterEndsAt: string | null;
  reason: string;
  actorId: string | null;
  actorName?: string | null;
  createdAt: string;
};

/** 합계 — 관리자·사장님 같은 SQL (`store_fee_relief_summary` · 원장 summary · breakdown) */
export type FeeReliefTotals = {
  count: number;
  storeCount: number;
  freeCount: number;
  standardFeeMinor: number;
  feeChargedMinor: number;
  reliefMinor: number;
  reliefVoidedMinor: number;
  reliefVoidedCount: number;
  netReliefMinor: number;
  reconciles: boolean;
};

export type FeeReliefStoreRow = {
  storeId: string;
  storeName: string;
  categoryName: string | null;
  categoryNameEn: string | null;
  count: number;
  standardFeeMinor: number;
  feeChargedMinor: number;
  reliefMinor: number;
  reliefVoidedMinor: number;
  reliefVoidedCount: number;
  netReliefMinor: number;
};

export type FeeReliefByRuleRow = {
  reliefId: string;
  count: number;
  storeCount: number;
  standardFeeMinor: number;
  feeChargedMinor: number;
  reliefMinor: number;
  reliefVoidedMinor: number;
  netReliefMinor: number;
};

export type FeeReliefSummary = {
  totals: FeeReliefTotals;
  byStore: FeeReliefStoreRow[];
  byRule: FeeReliefByRuleRow[];
};

/** 한 매장의 지금 수수료와 다음 일정 (`store_fee_relief_schedule`) */
export type FeeReliefSchedule = {
  storeId: string;
  asOf: string;
  normalFeePercent: number | null;
  normalFixedFee: number | null;
  /** 배달비 수입 요율(%) — 정책이 퍼센트 방식일 때만, 아니면 0 (옛 DB 응답엔 없음 → 0) */
  normalDeliveryFeePercent?: number;
  normalScope: string | null;
  current: FeeReliefRef | null;
  /** 경계마다 바뀌는 감면 — relief null = 그 시각부터 정상 요율 */
  upcoming: Array<{ from: string; relief: FeeReliefRef | null }>;
};

export type FeeReliefPreview = {
  windowStartsAt: string | null;
  windowEndsAt: string | null;
  storeCount: number;
  /** 대상 매장 중 이 감면으로 수수료가 줄지 않는 매장 수 (수수료 0 매장 · 감면 요율 ≥ 정상 요율) */
  noEffectCount: number;
  fullyCoveredCount: number;
  partlyCoveredCount: number;
  byCategory: Array<{
    categoryName: string | null;
    categoryNameEn: string | null;
    storeCount: number;
    normalPctMin: number | null;
    normalPctMax: number | null;
    appliedPctMin: number | null;
    appliedPctMax: number | null;
    fullyCoveredCount: number;
    partlyCoveredCount: number;
  }>;
  overlaps: Array<{ id: string; nameKo: string; nameEn: string; startsAt: string; endsAt: string }>;
};

export const FEE_RELIEF_RPC = {
  create: "admin_fee_relief_create",
  /** 관리자 감면 만들기 — 마무리 감사 DB 가 없으면 「함수 없음」으로 아무것도 만들지 않는다 (약속 지정이 조용히 빠지지 않게) */
  createV2: "admin_fee_relief_create_v2",
  update: "admin_fee_relief_update",
  preview: "admin_fee_relief_preview",
  summary: "store_fee_relief_summary",
  schedule: "store_fee_relief_schedule",
  launchPromise: "store_fee_relief_launch_promise",
} as const;

export type FeeReliefUpdateAction = "change_end" | "stop" | "cancel";

/** DB·API 오류 코드 → i18n 키 (store-fee-relief 카탈로그) */
export const FEE_RELIEF_ERROR_KEYS = {
  forbidden: "fee_relief_err_forbidden",
  invalid_window: "fee_relief_err_invalid_window",
  start_in_past: "fee_relief_err_start_in_past",
  end_before_start: "fee_relief_err_end_before_start",
  store_not_found: "fee_relief_err_store_not_found",
  invalid_rate: "fee_relief_err_invalid_rate",
  invalid_input: "fee_relief_err_invalid_input",
  reason_required: "fee_relief_err_reason_required",
  not_found: "fee_relief_err_not_found",
  stale_revision: "fee_relief_err_stale_revision",
  cancelled: "fee_relief_err_cancelled",
  already_ended: "fee_relief_err_already_ended",
  already_started: "fee_relief_err_already_started",
  not_started_use_cancel: "fee_relief_err_not_started_use_cancel",
  end_in_past: "fee_relief_err_end_in_past",
  before_signed_promise: "fee_relief_err_before_signed_promise",
  promise_overlap: "fee_relief_err_promise_overlap",
  promise_must_be_all_free: "fee_relief_err_promise_must_be_all_free",
  invalid_action: "fee_relief_err_invalid_input",
  migration_missing: "fee_relief_err_migration_missing",
} as const;
export type FeeReliefErrorCode = keyof typeof FEE_RELIEF_ERROR_KEYS;

/**
 * 감면 판정 코드 → 문구 키. 감면 코드가 아니면(서버·연결 오류·모르는 값) `null` — 「잘못된 입력」 으로 바꾸지 않는다
 * (최종 감사 T-8). 어드민 화면은 `adminFeeReliefErrorKey`(components/admin/stores/fee-relief/admin-fee-relief-error.ts)가
 * null 을 서버·연결·일반 실패 문구로 바꾼다. 이 파일은 회원 묶음에도 실리므로 어드민 문구 키를 넣지 않는다.
 */
export function feeReliefErrorKey(code: unknown): (typeof FEE_RELIEF_ERROR_KEYS)[FeeReliefErrorCode] | null {
  const c = String(code ?? "");
  return c in FEE_RELIEF_ERROR_KEYS ? FEE_RELIEF_ERROR_KEYS[c as FeeReliefErrorCode] : null;
}

const MANILA_OFFSET_MS = 8 * 3_600_000;

/** 필리핀 날짜(YYYY-MM-DD) 그날 00:00 PHT 의 UTC ISO */
export function manilaDayStartIso(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d) - MANILA_OFFSET_MS;
  const back = new Date(ms + MANILA_OFFSET_MS);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return new Date(ms).toISOString();
}

/** 입력 종료일(포함) → 저장 끝(제외) = 다음날 00:00 PHT */
export function manilaEndDayToExclusiveIso(day: string): string | null {
  const start = manilaDayStartIso(day);
  return start ? new Date(Date.parse(start) + 86_400_000).toISOString() : null;
}

/** 저장 끝(제외) → 화면 끝 「YYYY-MM-DD HH:mm:ss」 (끝 − 1초, PHT) */
export function formatReliefEndInclusive(endsAtIso: string | null | undefined): string {
  const ms = Date.parse(String(endsAtIso ?? ""));
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms - 1000 + MANILA_OFFSET_MS).toISOString().slice(0, 19).replace("T", " ");
}

/** 시작 「YYYY-MM-DD HH:mm:ss」 (PHT) */
export function formatReliefStart(startsAtIso: string | null | undefined): string {
  const ms = Date.parse(String(startsAtIso ?? ""));
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms + MANILA_OFFSET_MS).toISOString().slice(0, 19).replace("T", " ");
}

/** 「시작 ~ 끝(끝−1초)」 — 모든 화면 같은 표기. 시간대 꼬리표(PHT)는 문구 키가 붙인다. */
export function formatReliefWindow(startsAtIso: string, endsAtIso: string): string {
  return `${formatReliefStart(startsAtIso)} ~ ${formatReliefEndInclusive(endsAtIso)}`;
}

/** 짧은 끝 표기 — 끝이 자정이면 날짜만(「2027-02-28」), 아니면 「12-15 13:59:59」 */
export function formatReliefEndShort(endsAtIso: string | null | undefined): string {
  const ms = Date.parse(String(endsAtIso ?? ""));
  if (!Number.isFinite(ms)) return "—";
  const local = new Date(ms + MANILA_OFFSET_MS);
  const atMidnight = local.getUTCHours() === 0 && local.getUTCMinutes() === 0 && local.getUTCSeconds() === 0;
  const inclusive = formatReliefEndInclusive(endsAtIso);
  return atMidnight ? inclusive.slice(0, 10) : inclusive;
}

export function feeReliefStatus(
  r: Pick<FeeReliefRule, "startsAt" | "endsAt" | "cancelledAt">,
  stoppedEarly: boolean,
  now: Date = new Date()
): FeeReliefStatus {
  if (r.cancelledAt) return "cancelled";
  const t = now.getTime();
  if (Date.parse(r.startsAt) > t) return "scheduled";
  if (Date.parse(r.endsAt) > t) return "active";
  return stoppedEarly ? "stopped" : "ended";
}

/** 표시용 이름 (언어별) */
export function feeReliefName(r: { nameKo: string; nameEn: string }, lang: string): string {
  return lang === "ko" ? r.nameKo || r.nameEn : r.nameEn || r.nameKo;
}

/** 표시용 감면 후 요율 — 무료는 0, 인하는 min(감면 요율, 정상 요율) (DB 와 같은 규칙, 표시 전용) */
export function feeReliefAppliedPercent(kind: FeeReliefKind, reliefFeePercent: number | null, normalPercent: number | null): number | null {
  if (kind === "free") return 0;
  if (reliefFeePercent == null) return normalPercent;
  if (normalPercent == null) return reliefFeePercent;
  return Math.min(reliefFeePercent, normalPercent);
}

function str(v: unknown): string {
  return v == null ? "" : String(v);
}
function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function int(v: unknown): number {
  const n = Math.trunc(Number(v) || 0);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeFeeReliefRef(v: unknown): FeeReliefRef | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!o.id) return null;
  return {
    id: str(o.id),
    nameKo: str(o.name_ko),
    nameEn: str(o.name_en),
    kind: o.kind === "rate" || o.relief_kind === "rate" ? "rate" : "free",
    reliefFeePercent: num(o.relief_fee_percent),
    scope: (["all", "category", "topic", "store"].includes(str(o.scope)) ? str(o.scope) : "all") as FeeReliefScope,
    startsAt: str(o.starts_at),
    endsAt: str(o.ends_at),
    isLaunchPromise: o.is_launch_promise === true,
  };
}

export function normalizeFeeReliefRule(v: unknown): FeeReliefRule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!o.id) return null;
  return {
    id: str(o.id),
    nameKo: str(o.name_ko),
    nameEn: str(o.name_en),
    kind: o.relief_kind === "rate" ? "rate" : "free",
    reliefFeePercent: num(o.relief_fee_percent),
    scope: (["all", "category", "topic", "store"].includes(str(o.scope)) ? str(o.scope) : "all") as FeeReliefScope,
    categoryId: o.category_id ? str(o.category_id) : null,
    topicId: o.topic_id ? str(o.topic_id) : null,
    storeIds: Array.isArray(o.store_ids) ? (o.store_ids as unknown[]).map(str) : [],
    startsAt: str(o.starts_at),
    endsAt: str(o.ends_at),
    isLaunchPromise: o.is_launch_promise === true,
    reason: str(o.reason),
    cancelledAt: o.cancelled_at ? str(o.cancelled_at) : null,
    revision: int(o.revision),
    createdAt: str(o.created_at),
    updatedAt: str(o.updated_at),
  };
}

export function normalizeFeeReliefTotals(v: unknown): FeeReliefTotals {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    count: int(o.count),
    storeCount: int(o.store_count),
    freeCount: int(o.free_count),
    standardFeeMinor: int(o.standard_fee_minor),
    feeChargedMinor: int(o.fee_charged_minor),
    reliefMinor: int(o.relief_minor),
    reliefVoidedMinor: int(o.relief_voided_minor),
    reliefVoidedCount: int(o.relief_voided_count),
    netReliefMinor: int(o.net_relief_minor),
    reconciles: o.reconciles !== false,
  };
}

export function normalizeFeeReliefSummary(v: unknown): FeeReliefSummary {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const byStore = Array.isArray(o.by_store) ? (o.by_store as Record<string, unknown>[]) : [];
  const byRule = Array.isArray(o.by_relief) ? (o.by_relief as Record<string, unknown>[]) : [];
  return {
    totals: normalizeFeeReliefTotals(o.totals),
    byStore: byStore.map((r) => ({
      storeId: str(r.store_id),
      storeName: str(r.store_name),
      categoryName: r.category_name ? str(r.category_name) : null,
      categoryNameEn: r.category_name_en ? str(r.category_name_en) : null,
      count: int(r.count),
      standardFeeMinor: int(r.standard_fee_minor),
      feeChargedMinor: int(r.fee_charged_minor),
      reliefMinor: int(r.relief_minor),
      reliefVoidedMinor: int(r.relief_voided_minor),
      reliefVoidedCount: int(r.relief_voided_count),
      netReliefMinor: int(r.net_relief_minor),
    })),
    byRule: byRule.map((r) => ({
      reliefId: str(r.relief_id),
      count: int(r.count),
      storeCount: int(r.store_count),
      standardFeeMinor: int(r.standard_fee_minor),
      feeChargedMinor: int(r.fee_charged_minor),
      reliefMinor: int(r.relief_minor),
      reliefVoidedMinor: int(r.relief_voided_minor),
      netReliefMinor: int(r.net_relief_minor),
    })),
  };
}

export function normalizeFeeReliefSchedule(v: unknown): FeeReliefSchedule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const up = Array.isArray(o.upcoming) ? (o.upcoming as Record<string, unknown>[]) : [];
  return {
    storeId: str(o.store_id),
    asOf: str(o.as_of),
    normalFeePercent: num(o.normal_fee_percent),
    normalFixedFee: num(o.normal_fixed_fee),
    normalDeliveryFeePercent: num(o.normal_delivery_fee_percent) ?? 0,
    normalScope: o.normal_scope ? str(o.normal_scope) : null,
    current: normalizeFeeReliefRef(o.current),
    upcoming: up.map((s) => ({ from: str(s.from), relief: normalizeFeeReliefRef(s.relief) })),
  };
}

export function normalizeFeeReliefPreview(v: unknown): FeeReliefPreview {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const w = (o.window && typeof o.window === "object" ? o.window : {}) as Record<string, unknown>;
  const cats = Array.isArray(o.by_category) ? (o.by_category as Record<string, unknown>[]) : [];
  const ov = Array.isArray(o.overlaps) ? (o.overlaps as Record<string, unknown>[]) : [];
  return {
    windowStartsAt: w.starts_at ? str(w.starts_at) : null,
    windowEndsAt: w.ends_at ? str(w.ends_at) : null,
    storeCount: int(o.store_count),
    noEffectCount: int(o.no_effect_count),
    fullyCoveredCount: int(o.fully_covered_count),
    partlyCoveredCount: int(o.partly_covered_count),
    byCategory: cats.map((c) => ({
      categoryName: c.category_name ? str(c.category_name) : null,
      categoryNameEn: c.category_name_en ? str(c.category_name_en) : null,
      storeCount: int(c.store_count),
      normalPctMin: num(c.normal_pct_min),
      normalPctMax: num(c.normal_pct_max),
      appliedPctMin: num(c.applied_pct_min),
      appliedPctMax: num(c.applied_pct_max),
      fullyCoveredCount: int(c.fully_covered_count),
      partlyCoveredCount: int(c.partly_covered_count),
    })),
    overlaps: ov.map((x) => ({
      id: str(x.id),
      nameKo: str(x.name_ko),
      nameEn: str(x.name_en),
      startsAt: str(x.starts_at),
      endsAt: str(x.ends_at),
    })),
  };
}

/** 관리자 입력 검증 (서버가 다시 검증 — DB 가 최종) */
export type FeeReliefDraft = {
  nameKo: string;
  nameEn: string;
  kind: FeeReliefKind;
  reliefFeePercent: number | null;
  scope: FeeReliefScope;
  categoryId: string | null;
  topicId: string | null;
  storeIds: string[];
  /** 필리핀 날짜 — 오늘이면 「지금부터」 */
  startDay: string;
  /** 필리핀 날짜 (포함) */
  endDay: string;
  reason: string;
  /** 오픈 기념 약속(배너·입점 신청·서명의 「~까지 무료」) — 전체 매장·무료만 */
  isLaunchPromise: boolean;
};

export function validateFeeReliefDraft(d: FeeReliefDraft, now: Date = new Date()): FeeReliefErrorCode | null {
  if (!d.nameKo.trim() || !d.nameEn.trim() || d.nameKo.trim().length > 60 || d.nameEn.trim().length > 60) return "invalid_input";
  if (d.kind === "rate" && (d.reliefFeePercent == null || !(d.reliefFeePercent >= 0 && d.reliefFeePercent < 100))) return "invalid_rate";
  if (d.scope === "category" && !d.categoryId) return "invalid_input";
  if (d.scope === "topic" && !d.topicId) return "invalid_input";
  if (d.scope === "store" && d.storeIds.length === 0) return "store_not_found";
  if (d.isLaunchPromise && (d.scope !== "all" || d.kind !== "free")) return "promise_must_be_all_free";
  const s = manilaDayStartIso(d.startDay);
  const e = manilaEndDayToExclusiveIso(d.endDay);
  if (!s || !e) return "invalid_window";
  // 시작은 오늘(필리핀) 이후만 — 오늘이면 「지금부터」(feeReliefDraftToRpc). 지난 날짜는 일부 소급이 되므로 거부.
  const todayManila = new Date(now.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
  if (d.startDay < todayManila) return "start_in_past";
  if (Date.parse(e) <= Date.parse(s)) return "end_before_start";
  if (d.reason.trim().length < 2) return "reason_required";
  return null;
}

/** 초안 → DB 함수 인자 (오늘 시작이면 지금 시각 — DB 가 지금으로 맞춘다) */
export function feeReliefDraftToRpc(d: FeeReliefDraft, now: Date = new Date()): Record<string, unknown> {
  const s = manilaDayStartIso(d.startDay) as string;
  const startsAt = Date.parse(s) < now.getTime() ? now.toISOString() : s;
  return {
    name_ko: d.nameKo.trim(),
    name_en: d.nameEn.trim(),
    kind: d.kind,
    relief_fee_percent: d.kind === "rate" ? d.reliefFeePercent : null,
    scope: d.scope,
    category_id: d.scope === "category" ? d.categoryId : null,
    topic_id: d.scope === "topic" ? d.topicId : null,
    store_ids: d.scope === "store" ? d.storeIds : [],
    starts_at: startsAt,
    ends_at: manilaEndDayToExclusiveIso(d.endDay),
    reason: d.reason.trim(),
    is_launch_promise: d.isLaunchPromise && d.scope === "all" && d.kind === "free",
  };
}

/** 표시 PHT 「YYYY-MM-DD HH:mm」 (원장·카드 공용 — 기존 원장 포맷 그대로) */
export const formatReliefInstant = formatManilaDateTime;

/**
 * 시스템이 남긴 사유(이관·매장 무료 종료일 자동 처리)는 개발 문구 그대로 보이지 않게 문구 키로 바꾼다 (운영 실기 결함 3).
 * 관리자가 직접 쓴 사유는 null → 그대로 표시.
 */
export function feeReliefSystemReason(
  reason: string | null | undefined
): { key: "fee_relief_reason_migrated" | "fee_relief_reason_store_launch" | "fee_relief_reason_store_until" | "fee_relief_reason_covered_by_promise"; vars?: Record<string, string> } | null {
  const r = String(reason ?? "").trim();
  if (!r) return null;
  if (r === "migrated from delivery_launch_settings.free_until") return { key: "fee_relief_reason_migrated" };
  if (r.startsWith("launch_free_store:")) return { key: "fee_relief_reason_store_launch" };
  const until = /^store free until (\d{4}-\d{2}-\d{2})$/.exec(r);
  if (until) return { key: "fee_relief_reason_store_until", vars: { date: until[1] } };
  const covered = /^covered by launch promise until (.+)$/.exec(r);
  if (covered) return { key: "fee_relief_reason_covered_by_promise", vars: { date: formatReliefEndInclusive(covered[1]).slice(0, 10) } };
  return null;
}
