"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { reportInstallStepOnce } from "@/lib/ads-measurement/install-referral.client";

/**
 * 설치 단계 측정 S1 「둘러봄」 — 사용자가 화면을 한 번이라도 누른 뒤 첫 화면 주소와 다른 주소가 처음 나오면 1번 (비회원만).
 * 앱이 스스로 주소를 바꾸는 경우(시작 복원 등)를 「둘러봄」으로 세지 않으려고 누름이 먼저 있어야 한다.
 * 설계 `docs/marketing/install-funnel-measurement-design-2026-12-04.md` M3. 아무것도 그리지 않는다.
 */
export function InstallFunnelNavProbe(): null {
  const pathname = usePathname();
  const firstPath = useRef<string | null>(null);
  const touched = useRef(false);
  const done = useRef(false);

  useEffect(() => {
    const onDown = () => {
      touched.current = true;
    };
    window.addEventListener("pointerdown", onDown, { capture: true, passive: true, once: true });
    return () => window.removeEventListener("pointerdown", onDown, { capture: true });
  }, []);

  useEffect(() => {
    if (done.current || !pathname) return;
    if (firstPath.current === null) {
      firstPath.current = pathname;
      return;
    }
    if (pathname === firstPath.current || !touched.current) return;
    done.current = true;
    void reportInstallStepOnce("first_nav", null, { guestOnly: true });
  }, [pathname]);

  return null;
}
