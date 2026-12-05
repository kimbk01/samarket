/**
 * Capacitor bridge — DibayInAppReview (Android `DibayInAppReviewPlugin.java` · iOS `DibayInAppReviewPlugin.swift`).
 * 판단 기준은 「앱에 플러그인이 실제로 등록돼 있는가」 — 구 바이너리·웹은 null 이고 아무것도 하지 않는다.
 * 자동 요청은 계약 v3 이상 플러그인만 쓴다(시험폰에 남은 v2 바이너리는 없는 메서드를 부르지 않게).
 * 모든 질의는 제한 시간이 있다 — 브리지가 멈춰도 실행부가 풀린다.
 */
import { registerPlugin } from "@capacitor/core";
import { isCapacitorNativePlatform, resolveCapacitorShellPlatform } from "@/lib/platform/capacitor-native";
import { APP_REVIEW_NATIVE_QUERY_TIMEOUT_MS, type AppReviewPlatform } from "@/lib/app-review/app-review-policy";

export const APP_REVIEW_PLUGIN_ID = "DibayInAppReview" as const;
export const APP_REVIEW_PLUGIN_CONTRACT_MIN = 3;

export type AppReviewPending = { token: string; userId: string };
/** 폰 진행 중 기록 읽기 결과 — 모름(브리지 오류·시간 초과)이면 새 선점을 하지 않는다 */
export type AppReviewPendingRead = { state: "none" } | { state: "some"; pending: AppReviewPending } | { state: "unknown" };
export type AppReviewLaunchResult = { launched: boolean; reason?: string };

type DibayInAppReviewPlugin = {
  contractVersion(): Promise<{ version?: number }>;
  isStoreInstall(): Promise<{ storeInstall?: boolean }>;
  isBusy(): Promise<{ busy?: boolean; reason?: string }>;
  recentlyLaunched(): Promise<{ recent?: boolean }>;
  beginClaim(opts: { token: string; userId: string }): Promise<void>;
  getPending(): Promise<{ token?: string; userId?: string }>;
  clearPending(opts: { token: string }): Promise<void>;
  wasLaunched(opts: { token: string }): Promise<{ launched?: boolean }>;
  requestReview(opts: { token: string }): Promise<{ launched?: boolean; reason?: string }>;
};

const Plugin = registerPlugin<DibayInAppReviewPlugin>(APP_REVIEW_PLUGIN_ID);

/** 제한 시간 안에 끝나지 않으면 거절 */
export function withAppReviewTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("app_review_timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

const q = <T>(p: Promise<T>) => withAppReviewTimeout(p, APP_REVIEW_NATIVE_QUERY_TIMEOUT_MS);

/** 리뷰 플러그인이 등록된 설치 앱이면 플랫폼, 아니면 null (동기 — 가벼운 입구용) */
export function resolveAppReviewNativePlatform(): AppReviewPlatform | null {
  if (typeof window === "undefined") return null;
  if (!isCapacitorNativePlatform()) return null;
  const platform = resolveCapacitorShellPlatform();
  if (platform !== "android" && platform !== "ios") return null;
  const cap = (window as Window & { Capacitor?: { isPluginAvailable?: (name: string) => boolean } }).Capacitor;
  if (typeof cap?.isPluginAvailable !== "function" || cap.isPluginAvailable(APP_REVIEW_PLUGIN_ID) !== true) return null;
  return platform;
}

let contractCache: Promise<boolean> | null = null;

/** 자동 요청에 쓸 수 있는 플러그인(계약 v3 이상)이면 플랫폼. 성공한 확인만 기억한다 */
export async function resolveAppReviewReadyPlatform(): Promise<AppReviewPlatform | null> {
  const platform = resolveAppReviewNativePlatform();
  if (!platform) return null;
  if (!contractCache) {
    const pending = q(Plugin.contractVersion()).then((r) => (r?.version ?? 0) >= APP_REVIEW_PLUGIN_CONTRACT_MIN);
    contractCache = pending;
    pending.catch(() => {
      if (contractCache === pending) contractCache = null;
    });
  }
  try {
    return (await contractCache) ? platform : null;
  } catch {
    return null;
  }
}

let storeInstallCache: boolean | null = null;

/** 스토어 설치본인지 — 확인된 값만 기억(시간 초과·오류는 이번엔 거짓, 다음에 다시 확인) */
export async function isAppReviewStoreInstall(): Promise<boolean> {
  if (storeInstallCache !== null) return storeInstallCache;
  try {
    const r = await q(Plugin.isStoreInstall());
    storeInstallCache = r?.storeInstall === true;
    return storeInstallCache;
  } catch {
    return false;
  }
}

/** 통화·벨 중인지 — 확인 못 하면 바쁨(띄우지 않는 쪽) */
export async function isAppReviewNativeBusy(): Promise<boolean> {
  try {
    return (await q(Plugin.isBusy()))?.busy !== false;
  } catch {
    return true;
  }
}

/** 이 기기가 1년 안에 띄웠는지 — 확인 못 하면 참(선점하지 않는 쪽) */
export async function isAppReviewDeviceRecentlyLaunched(): Promise<boolean> {
  try {
    return (await q(Plugin.recentlyLaunched()))?.recent !== false;
  } catch {
    return true;
  }
}

/** 선점 전 토큰을 폰 저장소에 즉시 기록. 실패(다른 토큰이 이미 있음 `pending_exists` 포함)면 false(선점하지 않음) */
export async function beginAppReviewClaim(token: string, userId: string): Promise<boolean> {
  try {
    await q(Plugin.beginClaim({ token, userId }));
    return true;
  } catch {
    return false;
  }
}

export async function getAppReviewPending(): Promise<AppReviewPendingRead> {
  try {
    const r = await q(Plugin.getPending());
    // userId 는 빈 문자열일 수 있다(iOS 예전 상태) — 되돌림은 토큰만으로 맞추므로 복구에 지장 없음
    if (typeof r?.token === "string" && r.token.length > 0 && typeof r?.userId === "string") {
      return { state: "some", pending: { token: r.token, userId: r.userId } };
    }
    return { state: "none" };
  } catch {
    return { state: "unknown" };
  }
}

export async function clearAppReviewPending(token: string): Promise<void> {
  try {
    await q(Plugin.clearPending({ token }));
  } catch {
    /* 다음 실행 복구가 다시 정리 */
  }
}

/** 이 토큰으로 띄웠는지 (안 띄웠으면 폰이 그 토큰을 포기로 표시). 확인 못 하면 null */
export async function wasAppReviewLaunched(token: string): Promise<boolean | null> {
  try {
    const r = await q(Plugin.wasLaunched({ token }));
    return r?.launched === true;
  } catch {
    return null;
  }
}

/** 시스템 리뷰 창 요청 (네이티브가 바쁨 확인 → 「띄움」 기록 → 창). 거절·시간 초과는 그대로 던진다 */
export async function requestNativeAppReview(token: string, timeoutMs: number): Promise<AppReviewLaunchResult> {
  const r = await withAppReviewTimeout(Plugin.requestReview({ token }), timeoutMs);
  return { launched: r?.launched === true, reason: typeof r?.reason === "string" ? r.reason : undefined };
}
