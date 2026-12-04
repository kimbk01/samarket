/**
 * 화면 틀 안 오류 화면(`app/(main)/error.tsx`·`community-messenger/error.tsx`) 공용 처리 —
 * 설계 `app-resume-nav-flicker-design-2026-12-04` 2-5 (Owner 「승인, 구현」 2026-12-04 · 감사 4절 누락).
 *
 * 루트 `app/error.tsx` 에만 있던 「조각 실패면 빌드당 1회 새로 받기」와 기록이 화면 틀 안 오류 화면에는 없었다.
 * 그래서 배포 직후 옛 조각 실패가 화면 틀 안에서 잡히면 「다시 시도」(reset)가 같은 조각을 또 요청해 계속 실패했고 기록도 없었다.
 *
 * 통화 변경 규정: 통화 화면 주소이거나 내 통화가 있으면 새로 받지 않는다(통화를 끊지 않음 — 기록만).
 */
import { isCallSurfaceTransitionPath } from "@/components/route-transition/call-surface-transition-path";
import { readOwnLiveCall } from "@/lib/call/own-live-call";
import { isWebpackChunkLoadError, scheduleChunkReloadOncePerBuild } from "@/lib/next/import-with-chunk-retry";
import { noteEntryFailure } from "@/lib/telemetry/entry-telemetry.client";
import type { EntryFailureClass } from "@/lib/telemetry/entry-telemetry-contract";

/** 통화 중·통화 화면이면 새로 받지 않는다 — 판정 실패도 통화 중으로 본다 */
export function segmentReloadBlockedByCall(pathname: string | null): boolean {
  if (isCallSurfaceTransitionPath(pathname)) return true;
  try {
    return readOwnLiveCall() != null;
  } catch {
    return true;
  }
}

function currentPathname(): string | null {
  return typeof window !== "undefined" ? window.location.pathname : null;
}

/** 오류 화면이 보일 때 1번 — 기록(위치별 분류)·조각 실패면 빌드당 1회 새로 받기 */
export function onSegmentErrorShown(error: unknown, where: Extract<EntryFailureClass, "segment_error" | "messenger_error">): void {
  noteEntryFailure(where);
  if (isWebpackChunkLoadError(error) && !segmentReloadBlockedByCall(currentPathname())) {
    scheduleChunkReloadOncePerBuild();
  }
}

/** 「다시 시도」 — 조각 실패면 문서를 새로 받는다(reset 은 같은 조각을 또 요청). 통화 중이면 reset 만 */
export function retrySegmentError(error: unknown, reset: () => void): void {
  if (isWebpackChunkLoadError(error) && typeof window !== "undefined" && !segmentReloadBlockedByCall(currentPathname())) {
    window.location.reload();
    return;
  }
  reset();
}
