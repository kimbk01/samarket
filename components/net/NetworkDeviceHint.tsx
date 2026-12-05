"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { translate } from "@/lib/i18n/messages";
import type { AppLanguageCode } from "@/lib/i18n/config";
import {
  getNetworkHealthServerState,
  getNetworkHealthState,
  subscribeNetworkHealth,
} from "@/lib/net/network-health.client";

/**
 * 오류 화면 아래 한 줄 — 휴대폰 연결 문제일 때만(설계 §3-3 P2). 정상이면 아무것도 그리지 않는다.
 * **앱 셸(하단 상태 띠) 밖 화면만** 쓴다 — `app/global-error.tsx`·`app/error.tsx`. 셸 안 대기·오류 화면은 띠가 같은 안내를
 * 하므로 그리지 않는다(설계 `network-error-ui-ssot-audit-2026-12-05` §7-15). `includeDibay` 는 DIBAY 쪽 문제도 보일 때.
 * `lang` 을 주면 언어 공급자 밖(`global-error`)에서도 쓴다.
 */
export function NetworkDeviceHint({
  className = "",
  style,
  includeDibay = false,
  lang,
}: {
  className?: string;
  /** `global-error` 처럼 CSS 가 안 올 수 있는 화면 */
  style?: CSSProperties;
  includeDibay?: boolean;
  lang?: AppLanguageCode;
}) {
  const { t } = useI18n();
  const health = useSyncExternalStore(subscribeNetworkHealth, getNetworkHealthState, getNetworkHealthServerState);
  const key =
    health === "device_offline"
      ? "net_device_offline"
      : health === "device_unstable"
        ? "net_device_unstable"
        : includeDibay && health === "dibay_unreachable"
          ? "net_dibay_unreachable"
          : null;
  if (!key) return null;
  return (
    <p className={className} style={style} role="status" data-network-hint={health}>
      {lang ? translate(lang, key) : t(key)}
    </p>
  );
}
