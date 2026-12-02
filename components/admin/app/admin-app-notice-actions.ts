/**
 * 공지관리 공용 — 분류 이름 키 · 기존 PATCH 모드(숨기기·보이기 `is_active` / 보관 `archived` / 삭제 `soft_delete`) 호출.
 * 플랫폼 감사 v3 §3-10. 클라이언트 안전.
 */
import type { CustomerCenterContentType } from "@/lib/notices/customer-center-content";

/** `BOARD_LABEL` 과 같은 카탈로그 키 — 화면은 `t(key)` (언어 삼항 없이) */
export const APP_NOTICE_BOARD_LABEL_KEY = {
  notice: "notices_notices",
  system: "notices_system_notices",
  marketing: "notices_benefits_events",
  update: "notices_update_history",
} as const satisfies Record<CustomerCenterContentType, string>;

/** `DEFAULT_AUTHOR_LABEL` 과 같은 카탈로그 키 */
export const APP_NOTICE_DEFAULT_AUTHOR_KEY = {
  notice: "notices_dibay_ops",
  system: "notices_dibay_system",
  marketing: "notices_dibay",
  update: "notices_dibay_ops",
} as const satisfies Record<CustomerCenterContentType, string>;

export async function patchAdminAppNotice(
  id: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; error?: string; status: number }> {
  try {
    const res = await fetch(`/api/admin/app-notices/${encodeURIComponent(id)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && j.ok === true, error: j.error, status: res.status };
  } catch {
    return { ok: false, error: "network_error", status: 0 };
  }
}
