"use client";

/**
 * 어드민 감사 7단계 S5 (2026-12-04) — 정보 공유·모임 화면의 「결과 배너」 값을 공용 토스트(`useAdminToast`) 한 곳으로 보낸다.
 * 화면이 들고 있던 결과 state(`banner`·`notice`·`msg`) 대신 이 함수를 부른다. 값 모양은 기존 배너 그대로 받는다:
 *  - `AdminResultBanner` 모양 `{ ok: true, message, tone?: "warning" }` / `{ ok: false, code, message? }`
 *  - 신고·제한 화면 모양 `{ tone: "success" | "warning" | "error", text, extra? }`
 * 색 규칙: 성공 = 초록(3초), 경고(처리 안 됨) = 안내(3초) · 실패 사유가 붙은 부분 실패 = 닫을 때까지, 실패 = 빨강(닫을 때까지).
 * 실패 문구는 기존 배너와 같다 — 화면이 준 `message`, 없으면 `adminOperatorErrorMessage(code)`.
 */
import { useCallback } from "react";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";

export type AdminResultLike =
  | { ok: true; message: string; tone?: "warning" }
  | { ok: false; code: string; message?: string }
  | { tone: "success" | "warning" | "error"; text: string; extra?: readonly string[] }
  | null
  | undefined;

function withExtra(text: string, extra: readonly string[] | undefined): string {
  const lines = (extra ?? []).filter(Boolean);
  return lines.length ? [text, ...lines].join(" · ") : text;
}

/** 결과 값을 토스트로 — `null`·`undefined` 는 아무것도 하지 않는다(예전 「배너 닫기」 자리). */
export function useAdminResultToast(ko: boolean): (result: AdminResultLike, extra?: readonly string[]) => void {
  const toast = useAdminToast();
  return useCallback(
    (result: AdminResultLike, extra?: readonly string[]) => {
      if (!result) return;
      if ("tone" in result && "text" in result) {
        const lines = [...(result.extra ?? []), ...(extra ?? [])].filter(Boolean);
        const text = withExtra(result.text, lines);
        if (result.tone === "error") toast.error(text);
        // 7단계 재감사: 실패 사유 줄이 붙은 경고(부분 실패)는 읽을 시간이 필요해 닫을 때까지 남긴다
        else if (result.tone === "warning") (lines.length ? toast.error : toast.info)(text);
        else toast.success(text);
        return;
      }
      if (result.ok) {
        const text = withExtra(result.message, extra);
        if (result.tone === "warning") toast.info(text);
        else toast.success(text);
        return;
      }
      toast.error(withExtra(result.message ?? adminOperatorErrorMessage(result.code, ko), extra));
    },
    [toast, ko]
  );
}
