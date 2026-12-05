/**
 * 네트워크 안내 아이콘 4종 — 상태 띠(`NetworkStatusBar`)·실패 화면(`LoadFailureState`) 공용 단일 정의
 * (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-2 · 시안 `network-notice-mockup-2026-12-05.html`).
 */
import type { NetworkHealthState } from "@/lib/net/network-health.client";

export type NetworkNoticeTone = Exclude<NetworkHealthState, "ok"> | "restored";

const SVG_PROPS = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

/** 실패 화면 아이콘 — 연결 4종 + 서버가 응답했는데 실패(generic) */
export type LoadFailureIconTone = NetworkNoticeTone | "generic";

export function NetworkNoticeIcon({ tone, className }: { tone: LoadFailureIconTone; className?: string }) {
  if (tone === "generic") {
    return (
      <svg {...SVG_PROPS} className={className}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5" />
        <circle cx="12" cy="16.5" r="1" fill="currentColor" />
      </svg>
    );
  }
  if (tone === "device_offline") {
    return (
      <svg {...SVG_PROPS} className={className}>
        <path d="M2 8.5a15 15 0 0 1 20 0" />
        <path d="M5.5 12a10 10 0 0 1 13 0" />
        <path d="M9 15.5a5 5 0 0 1 6 0" />
        <circle cx="12" cy="19" r="1.2" fill="currentColor" />
        <path d="M3 3l18 18" />
      </svg>
    );
  }
  if (tone === "device_unstable") {
    return (
      <svg {...SVG_PROPS} className={className}>
        <path d="M2 8.5a15 15 0 0 1 20 0" opacity={0.35} />
        <path d="M5.5 12a10 10 0 0 1 13 0" opacity={0.35} />
        <path d="M9 15.5a5 5 0 0 1 6 0" />
        <circle cx="12" cy="19" r="1.2" fill="currentColor" />
        <path d="M20.5 12.5v4.5" />
        <circle cx="20.5" cy="20.2" r="0.9" fill="currentColor" />
      </svg>
    );
  }
  if (tone === "dibay_unreachable") {
    return (
      <svg {...SVG_PROPS} className={className}>
        <path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.2 9.2 4.5 4.5 0 0 0 7 18z" />
        <path d="M4 4l16 16" />
      </svg>
    );
  }
  return (
    <svg {...SVG_PROPS} className={className}>
      <path d="M2 8.5a15 15 0 0 1 20 0" />
      <path d="M5.5 12a10 10 0 0 1 13 0" />
      <circle cx="12" cy="17" r="1.2" fill="currentColor" />
      <path d="M15 19.5l2 2 4-4" />
    </svg>
  );
}
