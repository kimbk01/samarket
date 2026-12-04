import { useClientMembershipRecoveryFailed, useClientMembershipState } from "@/hooks/use-client-membership-state";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";

/**
 * MY 첫 화면을 손님 모양(로그인 카드)으로 그릴지 — 하단 탭 뼈대·`loading.tsx`(`MypageHubFirstFold`)·`MyContent`·
 * 머리글 오른쪽(`MyMypageHeaderActions`)이 같은 판정을 쓴다 (전체 감사 M4: 회원 모양 뼈대 → 로그인 카드 · 종이 있다가 사라짐).
 *
 * - 회원 확정 = 회원 모양 · 손님 확정 = 손님 모양. (기기에 사용자 캐시가 있으면 회원 상태는 처음부터 회원이다.)
 * - 확인 중: 로그인 쿠키가 없으면 손님 모양(확인이 끝나도 손님이다). 쿠키가 있거나 확인 재시도가 소진됐으면 회원 모양
 *   (로그인 회원의 첫 화면을 비우지 않고, 일시 장애로 회원을 손님 처리하지 않는 기존 계약).
 * - 쿠키 판정은 `useLoginCookieGuestHint` 하나(남은 위험 설계 판 2 §7-2-5) — 서버·hydration 첫 그림도 서버가 본 로그인 쿠키로
 *   정하므로 문서 열기(콜드 실행·새로고침) 때 손님이 회원 모양을 먼저 보지 않는다. 예전 localStorage 세션은 판정에 넣지 않는다.
 */
export function useMypageGuestShape(source: string): boolean {
  const membership = useClientMembershipState(source);
  const recoveryFailed = useClientMembershipRecoveryFailed();
  const noSession = useLoginCookieGuestHint();
  if (membership.status === "guest") return true;
  if (membership.status === "member") return false;
  return noSession && !recoveryFailed;
}
