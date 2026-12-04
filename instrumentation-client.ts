/**
 * Next 클라이언트 진입 훅 — hydration 전에 1회 실행된다(Next 16 `instrumentation-client`).
 * P3: 서버 본문 화면(홈)은 서버 본문 첫 프레임에서 네이티브 시작 화면 해제 — `releaseNativeSplashAtServerBodyFrame`.
 * 여기에는 그 밖의 일을 넣지 않는다(첫 화면 JS 실행 시간에 그대로 더해진다).
 * 예외: Next 공식 훅 `onRouterTransitionStart` — 이동 시작 경로만 기록(설계 app-resume-nav-flicker 1-1 재감사).
 */
import { releaseNativeSplashAtServerBodyFrame } from "@/lib/startup/startup-metrics";
import { noteRouterTransitionStart } from "@/lib/next/router-transition-tracker";

try {
  releaseNativeSplashAtServerBodyFrame();
} catch {
  /* 해제 실패 시 화면 준비 뒤 기존 경로가 해제한다 */
}

/** Next 가 화면 이동(push·replace·Link·뒤로) 시작 때 부른다 */
export function onRouterTransitionStart(url: string): void {
  try {
    noteRouterTransitionStart(url);
  } catch {
    /* 기록 실패는 무시 — 미리받기를 끊지 않는 쪽(예전 동작)이 된다 */
  }
}
