/** 어드민 재감사 v2 §4-9·§6-13 — 오류 응답 단일 정의 · 코드 → 문구 키 한 곳 */
import "@/lib/i18n/admin-catalog";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";
import { ADMIN_ERROR_CODE_KEYS, ADMIN_ERROR_GENERIC_KEY, adminErrorKey, adminErrorMessage } from "@/lib/admin/ui/admin-error-message";
import { MESSAGES, translate } from "@/lib/i18n/messages";
import type { MessageKey } from "@/lib/i18n/messages";
import { platformEventAdminErrorMessage } from "@/lib/platform-events/admin-validation";

afterEach(() => vi.restoreAllMocks());

describe("adminErrorResponse — 원문은 로그로만", () => {
  it("응답 = { ok:false, error:코드, errorKey } · 원문 없음 · 원문은 console.error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = adminErrorResponse("load_failed", 500, { message: 'relation "secret_table" does not exist', code: "42P01" });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: "load_failed", errorKey: "admin_err_load_failed" });
    expect(JSON.stringify(body)).not.toContain("secret_table");
    expect(log.mock.calls.flat().join(" ")).toContain("secret_table");
  });

  it("코드 자리에 원문이 오면 internal_error 로 바꾸고 원문은 로그로", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = adminErrorResponse('duplicate key value violates unique constraint "x_pkey"', 409);
    const body = await res.json();
    expect(body.error).toBe("internal_error");
    expect(JSON.stringify(body)).not.toContain("duplicate key");
    expect(log).toHaveBeenCalled();
  });

  it("extra 는 함께 싣되 ok·error·errorKey 를 덮어쓰지 못한다", async () => {
    const res = adminErrorResponse("forbidden", 403, undefined, { extra: { error: "x", degraded: true } });
    expect(await res.json()).toEqual({ degraded: true, ok: false, error: "forbidden", errorKey: "admin_api_err_forbidden" });
  });
});

describe("코드 → 문구 키 표", () => {
  it("표의 모든 키가 ko·en 카탈로그에 있다", () => {
    const ko = MESSAGES.ko as unknown as Record<string, string>;
    const en = MESSAGES.en as unknown as Record<string, string>;
    for (const [code, key] of Object.entries(ADMIN_ERROR_CODE_KEYS)) {
      expect(ko[key], `${code} → ${key} (ko)`).toBeTruthy();
      expect(en[key], `${code} → ${key} (en)`).toBeTruthy();
    }
  });

  it("없는 코드·원문은 일반 실패 문구 (원문 노출 금지)", () => {
    const t = (k: MessageKey) => translate("en", k);
    expect(adminErrorKey("no_such_code_xyz")).toBe(ADMIN_ERROR_GENERIC_KEY);
    expect(adminErrorMessage({ code: "Failed to fetch" }, t)).toBe(translate("en", ADMIN_ERROR_GENERIC_KEY));
    expect(adminErrorMessage({ json: { error: "request_failed_500" } }, t)).toBe(translate("en", ADMIN_ERROR_GENERIC_KEY));
    expect(adminErrorMessage({ json: { error: "forbidden" }, status: 403 }, t)).not.toBe("forbidden");
    expect(adminErrorMessage({ json: {}, status: 500 }, t)).toBe(translate("en", "net_dibay_error"));
  });
});

describe("이벤트 편집기 오류 — 영어 모드에서도 문구 키 (§6-13 · 감사 I3)", () => {
  it("영어면 title_required 같은 코드가 아니라 영어 문구", () => {
    const t = (k: MessageKey, v?: Record<string, string | number>) => translate("en", k, v);
    const msg = platformEventAdminErrorMessage("title_required", t);
    expect(msg).toBe(translate("en", "admin_platform_event_err_title_required"));
    expect(msg).not.toContain("title_required");
    const sec = platformEventAdminErrorMessage("section_cta_invalid_url", t);
    expect(sec).not.toContain("invalid_url");
    expect(platformEventAdminErrorMessage("category_too_long", t)).toContain("40");
  });
  it("한국어도 같은 표", () => {
    const t = (k: MessageKey, v?: Record<string, string | number>) => translate("ko", k, v);
    expect(platformEventAdminErrorMessage("title_required", t)).toBe("이벤트 제목을 입력해 주세요.");
    expect(platformEventAdminErrorMessage("zzz_unknown", t)).toBe("입력값을 확인해 주세요.");
  });
});
