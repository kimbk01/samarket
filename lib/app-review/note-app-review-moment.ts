/**
 * 앱 스토어 리뷰 요청 — 가벼운 입구 (화면·앱 시작 호스트는 이 파일만 import).
 * 설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §10-2 9 · §10-7 H.
 *
 * 리뷰 플러그인이 없으면(웹 브라우저·구 바이너리) 아무것도 하지 않고, 실행부(`app-review-runtime.ts` — 통화 상태 읽기 포함)를
 * 받지도 않는다. 플러그인이 있을 때만 동적으로 불러온다. 불러오기 실패는 삼킨다.
 */
import { addAppReviewActiveDay, appReviewLocalDay, type AppReviewMomentKind } from "@/lib/app-review/app-review-policy";
import { getAppReviewPending, resolveAppReviewNativePlatform } from "@/lib/app-review/native-app-review-bridge";

const DAYS_KEY = "dibay.appReview.v1.days";

export function readAppReviewActiveDays(): string[] {
  try {
    const raw = window.localStorage.getItem(DAYS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

/** 좋은 순간 성공 지점에서 부른다 (동기 · 예외 없음). 라운지 새 글 · 매장 리뷰 보냄 · 거래 후기 보냄(실제 거래) · 친구 수락 */
export function noteAppReviewMoment(kind: AppReviewMomentKind): void {
  if (typeof window === "undefined") return;
  if (!resolveAppReviewNativePlatform()) return;
  void import("@/lib/app-review/app-review-runtime")
    .then((m) => m.runAppReviewMomentEntry(kind))
    .catch(() => undefined);
}

/**
 * 앱을 열 때·다시 보일 때 (앱 시작 호스트). 사용일만 기기에 기록(요청 0건)하고,
 * 폰에 진행 중 리뷰 기록이 남아 있을 때만 실행부를 불러 복구한다.
 */
export function noteAppReviewAppOpen(now: Date = new Date()): void {
  if (typeof window === "undefined") return;
  if (!resolveAppReviewNativePlatform()) return;
  try {
    const next = addAppReviewActiveDay(readAppReviewActiveDays(), appReviewLocalDay(now));
    window.localStorage.setItem(DAYS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  void getAppReviewPending()
    .then((read) => {
      if (read.state !== "some") return;
      return import("@/lib/app-review/app-review-runtime").then((m) => m.runAppReviewRecoveryEntry());
    })
    .catch(() => undefined);
}
