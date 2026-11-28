"use client";

/**
 * 앱(Capacitor) 안 링크 처리 — 관리자·매장 사장님 화면 (설계 docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md §3-4 W1·W2).
 *
 * 앱 웹뷰에서는 「새 창」 링크와 파일 내려받기 링크가 동작하지 않는다(실측 근거: Capacitor 8.4 iOS `createWebViewWith` 가
 * 사파리로 넘김 → 로그인 안 된 사파리 · Android 웹뷰에 내려받기 처리기 없음). 화면마다 고치지 않고 여기 한 곳에서 잡는다.
 *
 * 규칙 (앱 안에서만 — 일반 브라우저는 원래 동작 그대로):
 * 1. 같은 사이트 `/api/admin/…` 링크(CSV 등 — 새 창·내려받기 표시와 상관없이) → 앱 안 브라우저로 `/admin/exports/open?to=…` 를 연다. 그 페이지가 관리자 확인 뒤
 *    원래 주소로 내려받기를 시작한다(권한·감사 기록은 원래 API 그대로). 로그인·세션 경로는 바꾸지 않는다.
 * 2. 같은 사이트 메신저 사진·파일 조회 주소 → 짧은 서명 주소로 바꿔 앱 안 브라우저 (메신저 파일 열기와 같은 방식).
 * 3. 같은 사이트 다른 화면의 「새 창」 링크 → 같은 화면 안에서 이동(뒤로 가기로 돌아옴).
 *    단 `/api/`·`/_next/` 와 파일 확장자가 있는 주소(화면이 아닌 응답)는 건드리지 않는다.
 * 4. 다른 사이트 https 「새 창」 링크 → 앱 안 브라우저 (http 는 건드리지 않음 — 앱 안 브라우저가 https 만 연다).
 *
 * 화면 쪽 onClick 이 먼저 돈 뒤(문서 버블 단계) 판정한다 — 화면이 이미 기본 동작을 막았으면 손대지 않는다.
 */

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { isCapacitorNativePlatform } from "@/lib/platform/capacitor-native";
import { openExternalUrl } from "@/lib/destination/open-destination";
import { isMessengerMediaRouteUrl } from "@/lib/community-messenger/media/messenger-media-ref";
import { resolveMessengerMediaUrlForExternalUse } from "@/lib/community-messenger/media/messenger-media-external-url";
import { adminExportOpenPageHref, isAdminApiDownloadPath } from "@/lib/admin/exports/admin-export-open";

export type InAppLinkDecision =
  | { kind: "none" }
  | { kind: "export"; url: string }
  | { kind: "media"; url: string }
  | { kind: "navigate"; path: string }
  | { kind: "external"; url: string };

/** 순수 판정 — 시험 `lib/admin/__tests__/in-app-link-decision.test.ts` */
export function decideInAppLink(input: {
  href: string;
  origin: string;
  targetBlank: boolean;
  download: boolean;
}): InAppLinkDecision {
  let url: URL;
  try {
    url = new URL(input.href, input.origin);
  } catch {
    return { kind: "none" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { kind: "none" };
  const sameOrigin = url.origin === input.origin;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // 앱 웹뷰를 관리자 API 응답(CSV·JSON)으로 넘기는 경우는 없다 — 링크 표시와 상관없이 내려받기 페이지로
  if (sameOrigin && isAdminApiDownloadPath(url.pathname)) {
    return { kind: "export", url: `${input.origin}${adminExportOpenPageHref(`${url.pathname}${url.search}`)}` };
  }
  if (!input.targetBlank) return { kind: "none" };
  if (sameOrigin && isMessengerMediaRouteUrl(path)) return { kind: "media", url: path };
  if (sameOrigin) {
    if (/^\/(api|_next)\//.test(url.pathname) || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) return { kind: "none" };
    return { kind: "navigate", path };
  }
  if (url.protocol !== "https:") return { kind: "none" };
  return { kind: "external", url: url.href };
}

export function InAppLinkHost({ scope }: { scope: string }) {
  const router = useRouter();
  useEffect(() => {
    if (typeof document === "undefined" || !isCapacitorNativePlatform()) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target as Element | null;
      const a = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || !a.closest(scope)) return;
      const decision = decideInAppLink({
        href: a.getAttribute("href") ?? "",
        origin: window.location.origin,
        targetBlank: (a.getAttribute("target") ?? "").toLowerCase() === "_blank",
        download: a.hasAttribute("download"),
      });
      if (decision.kind === "none") return;
      e.preventDefault();
      switch (decision.kind) {
        case "export":
          void openExternalUrl(decision.url);
          return;
        case "media":
          void resolveMessengerMediaUrlForExternalUse(decision.url).then((u) =>
            openExternalUrl(/^https?:\/\//i.test(u) ? u : `${window.location.origin}${u}`)
          );
          return;
        case "navigate":
          router.push(decision.path);
          return;
        case "external":
          void openExternalUrl(decision.url);
          return;
      }
    };
    // 버블 단계: React 는 루트 요소에서 처리하므로 document 버블은 화면 onClick 뒤에 온다.
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [router, scope]);
  return null;
}
