/**
 * Capacitor bridge — DibayInAppReview (Android `DibayInAppReviewPlugin.java` · iOS `DibayInAppReviewPlugin.swift`).
 * 판단 기준은 「앱에 플러그인이 실제로 등록돼 있는가」 — 구 바이너리·웹은 false 이고 아무것도 하지 않는다.
 */
import { registerPlugin } from "@capacitor/core";
import { isCapacitorNativePlatform, resolveCapacitorShellPlatform } from "@/lib/platform/capacitor-native";
import type { AppReviewPlatform } from "@/lib/app-review/app-review-policy";

export const APP_REVIEW_PLUGIN_ID = "DibayInAppReview" as const;

type DibayInAppReviewPlugin = {
  isStoreInstall(): Promise<{ storeInstall?: boolean }>;
  requestReview(): Promise<{ completed?: boolean }>;
};

const Plugin = registerPlugin<DibayInAppReviewPlugin>(APP_REVIEW_PLUGIN_ID);

/** 리뷰 플러그인이 있는 설치 앱이면 플랫폼, 아니면 null */
export function resolveAppReviewNativePlatform(): AppReviewPlatform | null {
  if (typeof window === "undefined") return null;
  if (!isCapacitorNativePlatform()) return null;
  const platform = resolveCapacitorShellPlatform();
  if (platform !== "android" && platform !== "ios") return null;
  const cap = (window as Window & { Capacitor?: { isPluginAvailable?: (name: string) => boolean } }).Capacitor;
  if (typeof cap?.isPluginAvailable !== "function" || cap.isPluginAvailable(APP_REVIEW_PLUGIN_ID) !== true) return null;
  return platform;
}

let storeInstallCache: Promise<boolean> | null = null;

/** 스토어 설치본인지 (한 번만 묻는다) */
export function isAppReviewStoreInstall(): Promise<boolean> {
  if (!storeInstallCache) {
    storeInstallCache = Plugin.isStoreInstall()
      .then((r) => r?.storeInstall === true)
      .catch(() => false);
  }
  return storeInstallCache;
}

/** 스토어 시스템 리뷰 창 요청 (결과는 스토어가 알려 주지 않는다) */
export async function requestNativeAppReview(): Promise<void> {
  await Plugin.requestReview();
}
