"use client";

import { translate } from "@/lib/i18n/messages";
import { normalizeAppLanguage } from "@/lib/i18n/config";
import type { MessageKey } from "@/lib/i18n/messages";
import { COMMON_API_ERROR_CODE_MAP } from "@/lib/http/common-api-error-code-map";

/**
 * 카테고리 관리 쓰기 — 서버 API 호출 (거래 Admin 설계 v2 §C-9 · D-05).
 * 예전에는 브라우저에서 categories/category_settings 를 직접 바꿨으나, RLS(profiles.role) 때문에
 * 0행 갱신인데 「성공」으로 보이던 문제가 있었다. 이제 서버(서비스 롤 + 반영 행 확인 + 감사)에서만 쓴다.
 */
export type CategoryAdminWriteResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const ERROR_KO: Record<string, string> = {
  category_in_use: "글이나 하위 카테고리가 있어 삭제할 수 없습니다. 비활성으로 바꾸거나 글을 옮긴 뒤 삭제해 주세요.",
  not_saved: "저장되지 않았습니다. 새로고침 후 다시 시도해 주세요.",
  not_found: "카테고리를 찾을 수 없습니다.",
  invalid_field_composition: "입력 항목 구성이 올바르지 않습니다.",
  name_slug_required: "이름과 주소(slug)를 입력해 주세요.",
  name_en_required: translate("ko", "admin_name_en_required"),
  forbidden_permission: "권한이 없습니다.",
};

/** DB 원인별 고정 코드 → 문구 키 (어드민 감사 9단계 재감사 · 서버 `categoryDbErrorCode`) */
const ERROR_KEY = {
  slug_taken: "admin_category_err_slug_taken",
  create_failed: "admin_category_err_create_failed",
  update_failed: "admin_category_err_update_failed",
  delete_blocked: "admin_category_err_delete_blocked",
} as const;

/** 서버 오류 코드 → 관리자에게 보일 문구 (키 방식은 화면 언어, 옛 문구 표는 그대로) */
export function categoryAdminErrorText(code: string): string {
  const lang = normalizeAppLanguage(typeof document !== "undefined" ? document.documentElement.lang : "ko");
  const key = ERROR_KEY[code as keyof typeof ERROR_KEY];
  if (key) return translate(lang, key);
  if (ERROR_KO[code]) return ERROR_KO[code]!;
  // 표에 없는 코드(`http_500`·`forbidden`·`network_error` …)는 원문 대신 공통 문구 (재감사 v2 §6-13).
  // 이 파일은 회원 화면 묶음에도 실리므로 어드민 오류 표(`lib/admin/ui/admin-error-message.ts`)를 import 하지 않는다.
  const fallback: MessageKey =
    code === "network_error"
      ? "common_network_error"
      : Object.prototype.hasOwnProperty.call(COMMON_API_ERROR_CODE_MAP, code)
        ? COMMON_API_ERROR_CODE_MAP[code]!
        : "common_error";
  return translate(lang, fallback);
}

export async function postCategoryAdminOp<T = object>(body: Record<string, unknown>): Promise<CategoryAdminWriteResult<T>> {
  try {
    const res = await fetch("/api/admin/trade/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
    if (res.ok && json.ok) return json as { ok: true } & T;
    const code = String(json.error ?? `http_${res.status}`);
    return { ok: false, error: categoryAdminErrorText(code) };
  } catch {
    // 브라우저 예외 문장(「Failed to fetch」)은 보이지 않는다 (재감사 v2 §6-13 · 감사 E1)
    return { ok: false, error: categoryAdminErrorText("network_error") };
  }
}
