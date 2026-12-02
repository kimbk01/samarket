import { extractEventIdFromPopupCta } from "@/lib/platform-promotion-lifecycle/content-visit-contract";

/**
 * 광고 감사 2026-12-01 후속(요청 예산): 「이번 실행에 본 이벤트」(`loadSessionCoordinatedEventIds`)는 이벤트로 가는 팝업만
 * 거른다(`isPopupCandidateCoordinatedAway`). 후보 중 이벤트 연결이 하나도 없으면 읽지 않아도 결과가 같다.
 * 정규화 전 값이라 넓게 본다 — 이동 대상(cta_target)·외부 주소(external_url) 어느 쪽이든 이벤트 경로면 읽는다.
 */
export function popupCandidatesNeedVisitedEvents(
  candidates: ReadonlyArray<{ ctaType?: string | null; ctaTarget?: string | null; externalUrl?: string | null }>
): boolean {
  return candidates.some(
    (c) =>
      Boolean(extractEventIdFromPopupCta({ ctaType: c.ctaType, ctaTarget: c.ctaTarget, href: c.ctaTarget })) ||
      Boolean(extractEventIdFromPopupCta({ ctaType: c.ctaType, ctaTarget: c.ctaTarget, href: c.externalUrl }))
  );
}
