"use client";

import { registerPlugin } from "@capacitor/core";
import {
  peekRegistrationPendingKnowledge,
  subscribeRegistrationPending,
} from "@/lib/auth/registration-pending-state.client";
import { getSupabaseClient } from "@/lib/supabase/client";
import { shouldReportInstallReferrer } from "@/lib/ads-measurement/install-source";

/**
 * 「가입 완료」 광고 측정 신호 — 앱 안 광고 부품(Meta·Firebase·TikTok)으로 1회 보낸다.
 * 설계 `docs/audit/ads-signup-event-design-2026-11-29.md` (Owner 「설계대로 구현」 2026-11-29).
 *
 * - 가입 완료 판정은 서버 값만 쓴다(`registration-pending-state` 가 `/api/me/signup-status` 등에서 받은 값).
 * - 계정 생성 7일 안 회원만 — 가입 관문 변경으로 단계를 채우는 예전 회원을 「광고로 온 새 가입」으로 세지 않는다.
 * - 기기 저장소 기록으로 사용자당 1회. 보낸 것이 확인될 때만 기록한다.
 * - 네이티브 플러그인(`DibayAdEvents`)이 없는 곳(구 앱·브라우저)에서는 아무것도 하지 않는다.
 * - 보내는 값 = 가입 방법(google·kakao·apple·email·other)뿐. 이름·연락처·사용자 ID 는 보내지 않는다.
 * - 운영 Supabase 요청 증가 0 — 이미 있는 세션(`getSession`, 네트워크 없음)만 읽는다.
 */

export const AD_SIGNUP_EVENT_PLUGIN_ID = "DibayAdEvents";
export const AD_SIGNUP_NEW_ACCOUNT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SENT_KEY_PREFIX = "dibay_ad_signup_sent:";
const INSTALL_SOURCE_SENT_KEY_PREFIX = "dibay_install_source_sent:";

export type AdSignupMethod = "google" | "kakao" | "apple" | "email" | "other";

export type InstallReferrerResult = {
  available?: boolean;
  reason?: string;
  referrer?: string;
  referrerClickTs?: number;
  installBeginTs?: number;
};

type DibayAdEventsPlugin = {
  signupComplete(options: { method: AdSignupMethod }): Promise<{ meta?: boolean; firebase?: boolean; tiktok?: boolean }>;
  /** 가입자 설치 출처 — Android 93+ · iOS 다음 빌드부터. 구 앱은 메서드 없음(거절) → 보내지 않는다 */
  installReferrer(): Promise<InstallReferrerResult>;
};

const DibayAdEvents = registerPlugin<DibayAdEventsPlugin>(AD_SIGNUP_EVENT_PLUGIN_ID);

type CapacitorGlobal = { isNativePlatform?: () => boolean; isPluginAvailable?: (name: string) => boolean };

function pluginAvailable(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap?.isNativePlatform?.() === true && cap.isPluginAvailable?.(AD_SIGNUP_EVENT_PLUGIN_ID) === true;
}

/**
 * 가입 방법 — 네이티브 가입(Android Google·iOS Apple·Kakao)은 서버가 `app_metadata.dibay_native_provider` 마커를 넣고
 * `provider` 는 합성 이메일 계정이라 "email" 로 남는다(`lib/auth/native/native-owner-session.server.ts`). 마커를 먼저 본다.
 * (서버 전용 모듈이라 키 이름만 같은 값으로 쓴다.)
 */
export function resolveAdSignupMethod(appMetadata: unknown): AdSignupMethod {
  const m = appMetadata && typeof appMetadata === "object" ? (appMetadata as Record<string, unknown>) : {};
  const nativeProvider = m.dibay_native_provider;
  if (nativeProvider === "google" || nativeProvider === "apple" || nativeProvider === "kakao") return nativeProvider;
  return normalizeAdSignupMethod(m.provider);
}

export function normalizeAdSignupMethod(provider: unknown): AdSignupMethod {
  const p = typeof provider === "string" ? provider.trim().toLowerCase() : "";
  if (p === "google" || p === "apple" || p === "email") return p;
  if (p === "kakao" || p.endsWith(":kakao") || p.includes("kakao")) return "kakao";
  return "other";
}

/** 계정 생성 시각이 지금부터 7일 안 — 시각을 모르면 false(보내지 않음) */
export function isNewAccountForAdSignup(createdAt: unknown, nowMs = Date.now()): boolean {
  if (typeof createdAt !== "string" || !createdAt) return false;
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return false;
  const age = nowMs - t;
  return age >= 0 && age <= AD_SIGNUP_NEW_ACCOUNT_WINDOW_MS;
}

function readSent(userId: string): boolean {
  try {
    return window.localStorage.getItem(SENT_KEY_PREFIX + userId) === "1";
  } catch {
    return true; // 저장소를 못 쓰면 중복을 막을 수 없으므로 보내지 않는다
  }
}

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return true; // 저장소를 못 쓰면 중복을 막을 수 없으므로 보내지 않는다
  }
}

/** 기록을 다시 읽어 확인 — 쓰기만 실패하면 같은 사람에게 7일 동안 거듭 보내게 되므로(재감사 #3) 이번 실행 동안 막는다 */
function markSent(userId: string): void {
  try {
    window.localStorage.setItem(SENT_KEY_PREFIX + userId, "1");
    if (window.localStorage.getItem(SENT_KEY_PREFIX + userId) === "1") return;
  } catch {
    /* 아래에서 이번 실행 동안 막는다 */
  }
  sentThisRun.add(userId);
}

/** 기기 기록이 안 될 때의 이번 실행 한정 기록 */
const sentThisRun = new Set<string>();
const installSourceThisRun = new Set<string>();

function nativePlatform(): "android" | "ios" | null {
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  const p = cap?.getPlatform?.();
  return p === "android" || p === "ios" ? p : null;
}

async function readAppVersionLabel(): Promise<string | null> {
  try {
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    const v = info.version?.trim();
    const b = info.build?.trim();
    return v ? (b ? `${v} (${b})` : v) : null;
  } catch {
    return null;
  }
}

/**
 * 가입자 설치 출처 1회 기록 — 설계 `docs/audit/install-attribution-design-2026-11-30.md`.
 * 가입 완료 신호와 같은 조건(서버 판정 완료·계정 7일 안)에서 사용자당 기기 1회. 실패해도 가입·화면에 영향 없음.
 */
export async function sendInstallSourceIfDue(userId: string): Promise<boolean> {
  const platform = nativePlatform();
  if (!platform) return false;
  const key = INSTALL_SOURCE_SENT_KEY_PREFIX + userId;
  if (installSourceThisRun.has(userId) || readFlag(key)) return false;
  installSourceThisRun.add(userId);
  let ref: InstallReferrerResult;
  try {
    ref = await DibayAdEvents.installReferrer();
  } catch {
    return false; // 구 앱 — 메서드 없음
  }
  if (!shouldReportInstallReferrer(ref)) {
    installSourceThisRun.delete(userId); // 일시 실패 — 다음 판정 알림 때 다시 읽는다
    return false;
  }
  try {
    const res = await fetch("/api/me/install-source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        platform,
        available: ref?.available === true,
        referrer: typeof ref?.referrer === "string" ? ref.referrer : "",
        referrer_click_ts: ref?.referrerClickTs ?? null,
        install_begin_ts: ref?.installBeginTs ?? null,
        app_version: await readAppVersionLabel(),
      }),
    });
    if (!res.ok) {
      installSourceThisRun.delete(userId);
      return false;
    }
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      /* 이번 실행 동안만 막는다 */
    }
    return true;
  } catch {
    installSourceThisRun.delete(userId);
    return false;
  }
}

let inFlight = false;

/** 조건이 맞으면 1회 보낸다. 보냈으면 true. */
export async function sendAdSignupEventIfDue(nowMs = Date.now()): Promise<boolean> {
  if (inFlight) return false;
  if (peekRegistrationPendingKnowledge(nowMs) !== "complete") return false;
  if (!pluginAvailable()) return false;
  const sb = getSupabaseClient();
  if (!sb) return false;
  inFlight = true;
  try {
    const { data } = await sb.auth.getSession();
    const user = data.session?.user;
    if (!user?.id) return false;
    if (!isNewAccountForAdSignup(user.created_at, nowMs)) return false;
    void sendInstallSourceIfDue(user.id).catch(() => undefined);
    if (sentThisRun.has(user.id) || readSent(user.id)) return false;
    const method = resolveAdSignupMethod(user.app_metadata);
    const result = await DibayAdEvents.signupComplete({ method });
    if (result && (result.meta === true || result.firebase === true || result.tiktok === true)) {
      markSent(user.id);
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    inFlight = false;
  }
}

let installed = false;

/** 루트(`AppBootProvider`) 모듈 로드 때 1회 설치 — 가입 판정이 바뀔 때마다 조건을 본다 */
export function installAdSignupEvent(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  subscribeRegistrationPending(() => {
    void sendAdSignupEventIfDue().catch(() => undefined);
  });
}

export function resetAdSignupEventForTests(): void {
  installed = false;
  inFlight = false;
  sentThisRun.clear();
  installSourceThisRun.clear();
}

/**
 * 설치 출처 「첫 실행 때 저장」(설계 `docs/audit/install-referral-first-open-design-2026-12-02.md`)이 같은 앱 부품을 쓰도록 내보내는 도우미.
 * 부품 등록(`registerPlugin`)을 두 번 하지 않기 위해 여기서만 등록한다. 기존 가입 신호 동작은 바꾸지 않는다.
 */
export const adEventsBridge = {
  available: (): boolean => pluginAvailable(),
  platform: (): "android" | "ios" | null => (typeof window === "undefined" ? null : nativePlatform()),
  readInstallReferrer: (): Promise<InstallReferrerResult> => DibayAdEvents.installReferrer(),
  appVersionLabel: (): Promise<string | null> => readAppVersionLabel(),
};
