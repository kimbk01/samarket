"use client";

/**
 * Admin 화면 상태 4종 (R1 공통 기준 · 수정 계획 2-5) — 로딩 / 빈 데이터 / 불러오기 실패 / 접근 거부.
 * "데이터 없음"과 "불러오기 실패"를 같은 문구로 표시하지 않는다.
 * - 빈 데이터: 필터가 걸려 있으면 「조건에 맞는 항목이 없습니다」 + [초기화]
 * - 실패: 오류 맵 문구 + [새로고침] · 접근 거부: 필요 권한 안내
 */

import type { ReactNode } from "react";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import {
  adminHttpStatusErrorMessage,
  adminOperatorErrorMessage,
  isAdminUnmappedError,
} from "@/lib/admin/operator-ux/operator-labels";
import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 언어 SSOT B4 — 불리언 언어 값으로 카탈로그 문구를 고른다(원래 `ko ? "…" : "…"` 와 같은 결과). */
function tx(ko: unknown, key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(ko ? "ko" : "en", key, vars);
}

const BOX = "rounded-ui-rect border px-4 py-6 text-center sam-text-body";

export function AdminLoadingState({ ko, label }: { ko: boolean; label?: string }) {
  return (
    <div data-admin-state="loading" className={`${BOX} border-sam-border bg-sam-surface text-sam-muted`} role="status">
      {label ?? tx(ko, "common_loading")}
    </div>
  );
}

export function AdminEmptyState({
  ko,
  message,
  action,
  onReset,
}: {
  ko: boolean;
  message?: string;
  action?: ReactNode;
  /** 필터가 걸린 목록 — 「조건에 맞는 항목이 없습니다」 + [초기화] */
  onReset?: () => void;
}) {
  const text =
    message ??
    (onReset
      ? tx(ko, "admin_ui_no_items_match_the_filters")
      : tx(ko, "admin_ui_nothing_to_show"));
  return (
    <div data-admin-state="empty" className={`${BOX} border-sam-border bg-sam-surface text-sam-muted`}>
      <p>{text}</p>
      {onReset || action ? (
        <div className="mt-3 flex justify-center gap-2">
          {onReset ? (
            <AdminActionButton variant="secondary" size="sm" onClick={onReset}>
              {adminCta("reset", ko)}
            </AdminActionButton>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  );
}

/** HTTP 403 / forbidden 계열 코드면 접근 거부, 그 외는 불러오기 실패. */
export function isAdminForbiddenCode(code: string | null | undefined, httpStatus?: number): boolean {
  if (httpStatus === 403) return true;
  const c = String(code ?? "");
  return c === "forbidden" || c === "forbidden_permission" || c === "super_admin_only";
}

/** 오류 맵 (수정 계획 2-5) — 아는 코드는 코드 문구, 모르는 코드·원문은 HTTP 상태 문구, 둘 다 없으면 불러오기 실패. */
export function adminErrorStateMessage(code: string | null | undefined, httpStatus: number | undefined, ko: boolean): string {
  const raw = String(code ?? "").trim();
  if (raw && !isAdminUnmappedError(raw)) return adminOperatorErrorMessage(raw, ko);
  if (httpStatus && httpStatus >= 400) return adminHttpStatusErrorMessage(httpStatus, ko);
  return adminOperatorErrorMessage(raw || "load_failed", ko);
}

export function AdminErrorState({
  ko,
  code,
  httpStatus,
  onRetry,
  message,
}: {
  ko: boolean;
  code: string | null | undefined;
  httpStatus?: number;
  onRetry?: () => void;
  /** 화면 전용 문구(예: 문의 오류 문구) — 있으면 공용 문구 대신 보인다 */
  message?: string;
}) {
  if (isAdminForbiddenCode(code, httpStatus)) {
    return <AdminForbiddenState ko={ko} code={code} />;
  }
  return (
    <div data-admin-state="error" role="alert" className={`${BOX} border-sam-danger bg-sam-danger-soft text-sam-fg`}>
      <p className="font-medium text-sam-danger">{tx(ko, "admin_ui_could_not_load")}</p>
      <p className="mt-1 text-[13px]">{message || adminErrorStateMessage(code, httpStatus, ko)}</p>
      {code || httpStatus ? (
        <AdminTechDetails ko={ko}>
          {httpStatus ? <div>HTTP {httpStatus}</div> : null}
          {code ? <div>{code}</div> : null}
        </AdminTechDetails>
      ) : null}
      {onRetry ? (
        <AdminActionButton variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
          {adminCta("refresh", ko)}
        </AdminActionButton>
      ) : null}
    </div>
  );
}

export function AdminForbiddenState({ ko, code }: { ko: boolean; code?: string | null }) {
  return (
    <div data-admin-state="forbidden" role="alert" className={`${BOX} border-sam-warning bg-sam-warning-soft text-sam-fg`}>
      <p className="font-medium">{tx(ko, "admin_ui_access_denied")}</p>
      <p className="mt-1 text-[13px]">{adminOperatorErrorMessage(code ?? "forbidden", ko)}</p>
    </div>
  );
}

/** 처리 결과 배너 — 성공/실패. 실패 문구는 오류 코드 맵을 거친다 (원시 코드 노출 금지). */
export function AdminResultBanner({
  ko,
  result,
  extra,
  onClose,
}: {
  ko: boolean;
  /** 결과 아래 덧붙이는 줄(부분 성공 경고 등) — 정보 공유·모임 결과도 이 배너 하나로 (설계 v2 §5-4 공통 「결과는 AdminResultBanner 하나」) */
  extra?: readonly string[];
  /** 실패 `message` = 화면이 이미 번역한 이유 문구(있으면 코드 대신 보인다) */
  /** 성공 `tone: "warning"` = 처리되지 않았지만 오류도 아닌 경우(다른 관리자가 먼저 바꿈 등) — 노란 배너 */
  result: { ok: true; message: string; tone?: "warning" } | { ok: false; code: string; message?: string } | null;
  onClose?: () => void;
}) {
  if (!result) return null;
  const ok = result.ok;
  const warn = result.ok && result.tone === "warning";
  return (
    <div
      data-admin-result={warn ? "warning" : ok ? "success" : "error"}
      role={ok ? "status" : "alert"}
      className={[
        "flex items-start justify-between gap-3 rounded-ui-rect border px-3 py-2 text-[13px]",
        warn
          ? "border-sam-warning bg-sam-warning-soft text-sam-fg"
          : ok
            ? "border-sam-success bg-sam-success-soft text-sam-fg"
            : "border-sam-danger bg-sam-danger-soft text-sam-fg",
      ].join(" ")}
    >
      <div className="min-w-0 space-y-1">
        <p>{ok ? result.message : (result.message ?? adminOperatorErrorMessage(result.code, ko))}</p>
        {extra?.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {onClose ? (
        <AdminActionButton variant="quiet" size="sm" className="shrink-0" onClick={onClose}>
          {adminCta("close", ko)}
        </AdminActionButton>
      ) : null}
    </div>
  );
}

/** 기술 정보 (UUID·원시 값) — 기본 접힘. 운영 화면 1차 정보로 쓰지 않는다. */
export function AdminTechDetails({ ko, children }: { ko: boolean; children: ReactNode }) {
  return (
    <details data-admin-tech-details="1" className="mt-2 text-[12px] text-sam-muted">
      <summary className="cursor-pointer select-none">{tx(ko, "admin_ui_technical_details")}</summary>
      <div className="mt-1 break-all font-mono">{children}</div>
    </details>
  );
}
