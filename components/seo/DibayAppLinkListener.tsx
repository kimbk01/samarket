"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { isCapacitorNativePlatform, resolveCapacitorShellPlatform } from "@/lib/platform/capacitor-native";
import { resolveDibayAppLinkPath } from "@/lib/seo/app-link-paths";

/**
 * 검색 결과 `https://dibay.app/...` 으로 iPhone 앱이 열렸을 때 → 앱의 같은 화면 (Owner 「앱 열기 진행」 2026-12-03).
 *
 * - iOS 만: 유니버설 링크는 Capacitor `appUrlOpen` 으로만 들어온다.
 *   Android 는 `MainActivity.mapHttpsDeepLinkToAppPath` 가 이미 같은 경로로 옮기므로 여기서 또 이동하지 않는다(두 번 이동 방지).
 * - 대상 = `lib/seo/app-link-paths.ts` 목록만. 친구 QR(`/f/`, 옛 주소)·`dibay://`(PushRouteListener)·로그인은 건드리지 않는다.
 * - 앱이 꺼져 있다가 열린 주소(`getLaunchUrl`)는 프로세스당 1회만 처리(친구 QR 리스너와 같은 규칙).
 * - 최상위 `app/layout.tsx` 에 둔다 — 로그인·키워드 화면(app/(seo)) 등 app/(main) 밖 화면에서도 링크를 받는다(독립 감사).
 */
let launchUrlConsumed = false;

export function DibayAppLinkListener() {
  const router = useRouter();
  useEffect(() => {
    if (typeof window === "undefined" || !isCapacitorNativePlatform()) return;
    if (resolveCapacitorShellPlatform() !== "ios") return;
    let remove: (() => void) | undefined;
    let cancelled = false;
    const handle = (url: string | undefined | null) => {
      const path = resolveDibayAppLinkPath(url);
      if (path) router.push(path);
    };
    void (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const sub = await App.addListener("appUrlOpen", (event) => handle(event.url));
        if (cancelled) {
          void sub.remove();
          return;
        }
        remove = () => void sub.remove();
        if (!launchUrlConsumed) {
          const launch = await App.getLaunchUrl().catch(() => undefined);
          if (!cancelled && !launchUrlConsumed) {
            launchUrlConsumed = true;
            handle(launch?.url);
          }
        }
      } catch {
        /* Capacitor App plugin unavailable */
      }
    })();
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [router]);
  return null;
}
