"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { NetworkNoticeIcon, type NetworkNoticeTone } from "@/components/net/network-status-icons";
import { resolveNetworkNoticeProblem, useNetworkNoticeProblem } from "@/lib/net/use-network-notice-problem";
import type { MessageKey } from "@/lib/i18n/messages";

/**
 * 네트워크 상태 띠 — 단일 정의 (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-2 · Owner 「승인, 구현 진행」 2026-12-05).
 *
 * 레거시 앱 실측(유튜브·페이스북, 12-05)과 같은 구조: 내용은 그대로 두고 아래쪽 한 줄로만 알린다 · 누를 버튼 없음 ·
 * 연결이 돌아오면 초록 「다시 연결됨」 2초 → 사라짐. 위치·색은 `app/app-bottom-nav.css` `.network-status-bar`.
 * 판정은 `lib/net/network-health.client.ts` 하나. 화면 안 실패 상자와 같이 띄우지 않는다(화면은 `LoadFailureState`).
 * 진입 기록(`net_notice`)은 판정 쪽(`network-health`)이 상태가 바뀔 때 1번 보낸다 — 띠 다시 마운트 중복 없음(감사 2차 §7-14).
 * 통화 화면은 이 띠를 그리지 않는다 — `WebConnectivityBanner` 가 예전 띠를 그대로 그린다(통화 변경 규정).
 */
export const NETWORK_STATUS_BAR_RESTORED_MS = 2_000;
/** 띠가 하단 탭 위에 있을 때 높이 — 떠 있는 버튼 올림 값(CSS `--network-status-bar-h`)과 같다 */
export const NETWORK_STATUS_BAR_HEIGHT_PX = 32;

const LABEL: Record<NetworkNoticeTone, MessageKey> = {
  device_offline: "net_bar_offline",
  device_unstable: "net_bar_unstable",
  dibay_unreachable: "net_bar_dibay",
  restored: "net_bar_restored",
};

/** 띠에 보일 문제 상태 — 단일 정의는 `lib/net/use-network-notice-problem.ts` (예전 import 경로 호환) */
export { resolveNetworkNoticeProblem };

export function NetworkStatusBar() {
  const { t } = useI18n();
  const problem = useNetworkNoticeProblem();
  const [restored, setRestored] = useState(false);
  const [prevProblem, setPrevProblem] = useState<typeof problem>(problem);
  /**
   * 문제 → 정상 전환에서만 「다시 연결됨」 2초. 바뀐 그 그림 안에서 바로 정한다(그리는 중 상태 조정) — 효과에서 정하면
   * 정상으로 바뀐 첫 그림에서 띠가 사라졌다 다시 나와 내용이 32px 튈 수 있다(최종 감사 2026-12-06 낮음 16).
   */
  if (problem !== prevProblem) {
    setPrevProblem(problem);
    setRestored(problem === null && prevProblem !== null);
  }
  useEffect(() => {
    if (!restored) return;
    const timer = window.setTimeout(() => setRestored(false), NETWORK_STATUS_BAR_RESTORED_MS);
    return () => window.clearTimeout(timer);
  }, [restored]);

  const tone: NetworkNoticeTone | null = problem ?? (restored ? "restored" : null);

  /** 떠 있는 버튼 올림 — 띠가 보이는 동안 html 표시만 단다. 올림 값은 띠가 아래쪽 전체 폭일 때만 CSS 가 준다(`app/app-bottom-nav.css`) */
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (tone) root.setAttribute("data-network-notice", tone);
    else root.removeAttribute("data-network-notice");
  }, [tone]);
  /** 띠가 사라질 때만 표시를 뗀다 — 상태가 바뀔 때마다 뗐다 붙이지 않게 */
  useLayoutEffect(
    () => () => {
      document.documentElement.removeAttribute("data-network-notice");
    },
    []
  );

  if (!tone) return null;
  return (
    <div role="status" aria-live="polite" className="network-status-bar" data-tone={tone} data-network-notice={tone}>
      <NetworkNoticeIcon tone={tone} />
      <span>{t(LABEL[tone])}</span>
    </div>
  );
}
