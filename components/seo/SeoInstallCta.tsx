"use client";

import { useEffect, useState } from "react";
import { isCapacitorNativePlatform } from "@/lib/platform/capacitor-native";

/**
 * 키워드 화면 「앱 받기」 — `/download?go=1`(서버가 기기별 스토어로 바로 이동).
 * 앱 안(검색 결과 앱 링크로 열린 경우)에서는 숨긴다 — 이미 설치된 앱에서 스토어로 보내지 않는다(독립 감사 2026-12-03).
 * 서버 HTML 에는 그대로 있어 검색 로봇·웹 방문자에게는 항상 보인다.
 */
export function SeoInstallCta({ href, label, className }: { href: string; label: string; className: string }) {
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    setInApp(isCapacitorNativePlatform());
  }, []);
  if (inApp) return null;
  return (
    <a href={href} className={className}>
      {label}
    </a>
  );
}
