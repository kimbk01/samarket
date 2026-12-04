/**
 * 전체 광고 목록 「여러 개 한 번에」 (설계 v4 §5-1 · §6-2) — 순수 함수 (화면 · 묶음 조치 API · 시험 공용).
 * 조치 = 일시중지 · 종료 · 삭제. 각 행은 단건과 같은 판정 표로 거르고(켜진 API 버튼만), 서버는 단건 조치를 한 건씩 부른다
 * (`server/run-ads-console-action.ts` · 최대 `ADS_CONSOLE_BULK_MAX` 건 · 다시 시도 없음 · 행마다 결과).
 * 확인창에 개수와 돈 합계(결제 금액)를 보인다. 회원·매장 광고의 종료·삭제는 귀책(운영 사유 / 광고주 사유)을 한 번 고른다.
 */
import { appLanguageOf } from "@/lib/i18n/pick-by-language";
import type { AdminAdDeleteFault } from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { adsConsoleMatrixInputOf, resolveAdsConsoleButtons } from "@/lib/admin/ads-console/action-matrix";
import type { AdsConsoleKind, AdsConsoleRow } from "@/lib/admin/ads-console/types";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";

export const ADS_CONSOLE_BULK_ACTIONS = ["pause", "end", "delete"] as const;
export type AdsConsoleBulkAction = (typeof ADS_CONSOLE_BULK_ACTIONS)[number];
export function isAdsConsoleBulkAction(v: unknown): v is AdsConsoleBulkAction {
  return typeof v === "string" && (ADS_CONSOLE_BULK_ACTIONS as readonly string[]).includes(v);
}

/** 한 번에 처리하는 최대 건수 (목록 한 쪽 최대 100 중 · 요청 하나가 너무 길어지지 않게) */
export const ADS_CONSOLE_BULK_MAX = 50;

export const ADS_CONSOLE_BULK_URL = "/api/admin/ads-console/action/bulk";

type BulkRow = Pick<AdsConsoleRow, "kind" | "id" | "status" | "advertiserClass" | "payStatus" | "deleteKind" | "pausedBy"> & {
  family?: string | null;
};

/** 이 행에 이 묶음 조치를 할 수 있나 — 단건 판정 표에서 켜진 API 버튼일 때만 */
export function adsConsoleBulkEligible(row: BulkRow, action: AdsConsoleBulkAction): boolean {
  // 삭제됨 행의 「삭제」는 영구 삭제 — 여러 개 한 번에는 하지 않는다(한 건씩 확인창에서만 · 설계 v4 5-1)
  if (action === "delete" && row.status === "deleted") return false;
  const b = resolveAdsConsoleButtons(adsConsoleMatrixInputOf(row)).find((x) => x.action === action);
  return Boolean(b && b.enabled && b.mode === "api");
}

/** 귀책을 골라야 하는 행 — 회원·매장 광고의 종료·삭제(종료 함수가 사유를 요구한다) */
export function adsConsoleBulkNeedsFault(row: Pick<AdsConsoleRow, "advertiserClass">, action: AdsConsoleBulkAction): boolean {
  return action !== "pause" && row.advertiserClass !== "operator";
}

/** 고른 행 → 할 수 있는 행 / 못 하는 행 */
export function adsConsoleBulkSplit<T extends BulkRow>(rows: readonly T[], action: AdsConsoleBulkAction): { ok: T[]; skipped: T[] } {
  const ok: T[] = [];
  const skipped: T[] = [];
  for (const r of rows) (adsConsoleBulkEligible(r, action) ? ok : skipped).push(r);
  return { ok, skipped };
}

/** 돈 합계 — 결제한 광고의 결제 금액 (포인트 P · Cash minor). 무료·미결제·보류는 0. */
export function adsConsoleBulkMoneyTotal(
  rows: readonly Pick<AdsConsoleRow, "currency" | "payAmount" | "payStatus">[]
): { point: number; cashMinor: number } {
  let point = 0;
  let cashMinor = 0;
  for (const r of rows) {
    if (r.currency === "free" || r.payAmount == null) continue;
    const paid = r.payStatus === "paid" || r.payStatus === "partial_refund";
    if (!paid) continue;
    if (r.currency === "point") point += r.payAmount;
    else cashMinor += r.payAmount;
  }
  return { point, cashMinor };
}

export type AdsConsoleBulkItem = {
  kind: AdsConsoleKind;
  id: string;
  /** DIPICK 배너·매장 홍보 — 목록에서 본 판(동시 처리 보호 · 광고 감사 2026-12-01) */
  expectedLifecycle?: string;
  expectedUpdatedAt?: string;
};

/** 묶음 요청 본문 */
export function adsConsoleBulkBody(
  action: AdsConsoleBulkAction,
  rows: readonly (Pick<AdsConsoleRow, "kind" | "id"> & Partial<Pick<AdsConsoleRow, "version">>)[],
  opts: { reason: string; fault: AdminAdDeleteFault | null; lang: "ko" | "en" }
): { action: AdsConsoleBulkAction; items: AdsConsoleBulkItem[]; reason: string; fault: AdminAdDeleteFault | null; lang: "ko" | "en" } {
  return {
    action,
    items: rows.map((r) => ({
      kind: r.kind,
      id: r.id,
      ...(r.version ? { expectedLifecycle: r.version.lifecycle, expectedUpdatedAt: r.version.updatedAt } : {}),
    })),
    reason: opts.reason.trim(),
    fault: opts.fault,
    lang: opts.lang,
  };
}

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/** 묶음 요청 검사 — 잘못된 값이면 오류 코드 */
export function parseAdsConsoleBulkBody(
  raw: unknown
):
  | { ok: true; action: AdsConsoleBulkAction; items: AdsConsoleBulkItem[]; reason: string; fault: AdminAdDeleteFault | null; lang: "ko" | "en" }
  | { ok: false; error: "invalid_input" | "too_many" | "empty" | "reason_required" } {
  const b = (raw ?? {}) as Record<string, unknown>;
  if (!isAdsConsoleBulkAction(b.action) || !Array.isArray(b.items)) return { ok: false, error: "invalid_input" };
  if (b.items.length === 0) return { ok: false, error: "empty" };
  if (b.items.length > ADS_CONSOLE_BULK_MAX) return { ok: false, error: "too_many" };
  const seen = new Set<string>();
  const items: AdsConsoleBulkItem[] = [];
  for (const it of b.items) {
    const o = (it ?? {}) as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.trim() : "";
    if (!isAdsConsoleKind(o.kind) || !ID_RE.test(id)) return { ok: false, error: "invalid_input" };
    const key = `${o.kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const expectedLifecycle = typeof o.expectedLifecycle === "string" ? o.expectedLifecycle.trim() : "";
    const expectedUpdatedAt = typeof o.expectedUpdatedAt === "string" ? o.expectedUpdatedAt.trim() : "";
    items.push({
      kind: o.kind,
      id,
      ...(expectedLifecycle && expectedUpdatedAt ? { expectedLifecycle, expectedUpdatedAt } : {}),
    });
  }
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (reason.length < 2) return { ok: false, error: "reason_required" };
  const fault = b.fault === "operator" || b.fault === "advertiser" ? b.fault : null;
  if (b.fault != null && fault == null) return { ok: false, error: "invalid_input" };
  return { ok: true, action: b.action, items, reason, fault, lang: appLanguageOf(b.lang) };
}

/** 단건 조치 본문(payload) — 일시중지 = 사유 · 종료 = 사유 + 종료 사유 · 삭제 = 사유 + 귀책 */
export function adsConsoleBulkPayload(
  action: AdsConsoleBulkAction,
  opts: { reason: string; fault: AdminAdDeleteFault | null; lang: "ko" | "en" }
): Record<string, unknown> {
  const p: Record<string, unknown> = { reason: opts.reason, lang: opts.lang };
  if (action === "end" && opts.fault) p.endReason = opts.fault;
  if (action === "delete" && opts.fault) p.fault = opts.fault;
  return p;
}

export type AdsConsoleBulkResult = {
  kind: AdsConsoleKind;
  id: string;
  ok: boolean;
  status: number;
  error: string | null;
  reasonKey: string | null;
};

/** 결과 요약 */
export function adsConsoleBulkSummary(results: readonly AdsConsoleBulkResult[]): { done: number; failed: number } {
  let done = 0;
  for (const r of results) if (r.ok) done += 1;
  return { done, failed: results.length - done };
}
