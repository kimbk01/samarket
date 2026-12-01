"use client";

import type { AuthProviderPublic } from "@/lib/auth/auth-providers";
import { runSingleFlight } from "@/lib/http/run-single-flight";

export type LoginMethodsResult = {
  providers: AuthProviderPublic[];
  /** 로그인 방법 목록을 정상으로 받았는가 (false = 「불러오지 못했어요」) */
  providersOk: boolean;
  /** 아이디 로그인 노출 — 설정이 없거나 못 받으면 true (기존 동작) */
  passwordEnabled: boolean;
};

/**
 * 로그인 방법(SNS 공급자 + 아이디 로그인 설정) 조회 — 로그인 창·내정보 로그인 카드·로그인 전체 화면 공용 단일 정의
 * (비회원 로그인 단일화 2026-12-01). 단일 비행 응답은 호출자끼리 공유하므로 본문은 `clone()` 으로 읽는다.
 */
export async function fetchLoginMethods(): Promise<LoginMethodsResult> {
  try {
    const [providersRes, settingsRes] = await Promise.all([
      runSingleFlight("auth-login-methods:providers", () =>
        fetch("/api/auth-providers?enabled=true", { credentials: "include", cache: "no-store" }),
      ),
      runSingleFlight("auth-login-methods:settings", () =>
        fetch("/api/auth/login-settings", { credentials: "include", cache: "no-store" }),
      ),
    ]);
    const providersJson = (await providersRes.clone().json().catch(() => null)) as
      | { ok?: boolean; providers?: AuthProviderPublic[] }
      | null;
    const settingsJson = (await settingsRes.clone().json().catch(() => null)) as
      | { ok?: boolean; settings?: Array<{ provider?: string; enabled?: boolean }> }
      | null;
    const providersOk = Boolean(providersRes.ok && providersJson?.ok && Array.isArray(providersJson.providers));
    let passwordEnabled = true;
    if (settingsRes.ok && settingsJson?.ok && Array.isArray(settingsJson.settings)) {
      const passwordSetting = settingsJson.settings.find((item) => item.provider === "password");
      if (passwordSetting) passwordEnabled = passwordSetting.enabled === true;
    }
    return {
      providers: providersOk && providersJson?.providers ? providersJson.providers : [],
      providersOk,
      passwordEnabled,
    };
  } catch {
    return { providers: [], providersOk: false, passwordEnabled: true };
  }
}
