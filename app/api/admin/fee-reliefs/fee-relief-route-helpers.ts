/**
 * 관리자 감면 API 공용 — 오류 코드 → HTTP 상태 · 요청 본문 → 초안 (경로 파일은 Next 규칙상 GET·POST 등만 내보낸다).
 * 금액 계산 없음. 값 검증은 `validateFeeReliefDraft`, 최종 판정은 DB 함수.
 */
import {
  FEE_RELIEF_ERROR_KEYS,
  type FeeReliefDraft,
  type FeeReliefKind,
  type FeeReliefScope,
  type FeeReliefUpdateAction,
} from "@/lib/stores/fee-relief/fee-relief-contract";

/** 감면 오류 코드 → HTTP 상태 (알 수 없는 DB 오류는 500 · 원문은 서버 로그만) */
export function feeReliefHttpStatus(code: string): number {
  if (code === "forbidden") return 403;
  if (code === "not_found") return 404;
  if (code === "stale_revision") return 409;
  if (code === "migration_missing") return 503;
  return code in FEE_RELIEF_ERROR_KEYS ? 400 : 500;
}

/** 응답에 실을 오류 코드 — 알려진 코드만, 그 외는 `server_error` */
export function feeReliefPublicError(code: string): string {
  return code in FEE_RELIEF_ERROR_KEYS ? code : "server_error";
}

function str(v: unknown): string {
  return v == null ? "" : String(v);
}

const SCOPES: readonly FeeReliefScope[] = ["all", "category", "topic", "store"];

/** 요청 본문 → 초안 (모양만 맞춘다) — 방식·대상이 틀리면 null */
export function parseFeeReliefDraftBody(body: unknown): FeeReliefDraft | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const kind: FeeReliefKind | null = o.kind === "rate" ? "rate" : o.kind === "free" ? "free" : null;
  const scope = str(o.scope) as FeeReliefScope;
  if (!kind || !SCOPES.includes(scope)) return null;
  const pct = o.reliefFeePercent == null || o.reliefFeePercent === "" ? null : Number(o.reliefFeePercent);
  return {
    nameKo: str(o.nameKo).slice(0, 120),
    nameEn: str(o.nameEn).slice(0, 120),
    kind,
    reliefFeePercent: pct != null && Number.isFinite(pct) ? pct : null,
    scope,
    categoryId: str(o.categoryId).trim() || null,
    topicId: str(o.topicId).trim() || null,
    storeIds: Array.isArray(o.storeIds)
      ? [...new Set((o.storeIds as unknown[]).map((s) => str(s).trim()).filter(Boolean))].slice(0, 500)
      : [],
    startDay: str(o.startDay).trim(),
    endDay: str(o.endDay).trim(),
    reason: str(o.reason).slice(0, 1000),
    isLaunchPromise: o.isLaunchPromise === true,
  };
}

export type FeeReliefPatchInput = {
  revision: number;
  action: FeeReliefUpdateAction;
  /** 필리핀 날짜(포함) — 끝 시각 변경일 때만 */
  newEndDay: string | null;
  reason: string;
};

/** PATCH 본문 → 입력 (모양 오류면 오류 코드) */
export function parseFeeReliefPatchBody(body: unknown): FeeReliefPatchInput | { error: "invalid_input" | "reason_required" | "invalid_window" } {
  if (!body || typeof body !== "object") return { error: "invalid_input" };
  const o = body as Record<string, unknown>;
  const revision = Number(o.revision);
  const action = str(o.action) as FeeReliefUpdateAction;
  if (!Number.isInteger(revision) || revision < 0) return { error: "invalid_input" };
  if (action !== "change_end" && action !== "stop" && action !== "cancel") return { error: "invalid_input" };
  const reason = str(o.reason).trim().slice(0, 1000);
  if (reason.length < 2) return { error: "reason_required" };
  const newEndDay = action === "change_end" ? str(o.newEndDay).trim() : "";
  if (action === "change_end" && !/^\d{4}-\d{2}-\d{2}$/.test(newEndDay)) return { error: "invalid_window" };
  return { revision, action, newEndDay: newEndDay || null, reason };
}
