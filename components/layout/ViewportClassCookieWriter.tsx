"use client";

import { useEffect } from "react";
import { viewportClassForWidth, writeViewportClassCookie } from "@/lib/ui/viewport-class-cookie";
import { APP_MESSENGER_SPLIT_MEDIA_QUERY } from "@/lib/ui/app-viewport-layout-breakpoints";

/** 화면 구간 쿠키(`dibay_vp`)를 지금 폭으로 맞춘다 — 회전·창 크기 변경 때도(768 경계를 넘을 때만 바뀜). 그림 없음 */
export function ViewportClassCookieWriter() {
  useEffect(() => {
    const m = window.matchMedia(APP_MESSENGER_SPLIT_MEDIA_QUERY);
    const sync = () => writeViewportClassCookie(viewportClassForWidth(window.innerWidth));
    sync();
    m.addEventListener("change", sync);
    return () => m.removeEventListener("change", sync);
  }, []);
  return null;
}
