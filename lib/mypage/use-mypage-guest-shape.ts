import { useSyncExternalStore } from "react";
import { useClientMembershipRecoveryFailed, useClientMembershipState } from "@/hooks/use-client-membership-state";
import { readAccountIsGuest } from "@/lib/home/account-shape-memory";

const noopSubscribe = () => () => {};
const serverFalse = () => false;
/** 로그인 쿠키(또는 예전 저장 세션)가 없다 */
const readNoSession = () => readAccountIsGuest() === true;

/**
 * MY 첫 화면을 손님 모양(로그인 카드)으로 그릴지 — 하단 탭 뼈대·`loading.tsx`(`MypageHubFirstFold`)·`MyContent`·
 * 머리글 오른쪽(`MyMypageHeaderActions`)이 같은 판정을 쓴다 (전체 감사 M4: 회원 모양 뼈대 → 로그인 카드 · 종이 있다가 사라짐).
 *
 * - 회원 확정 = 회원 모양 · 손님 확정 = 손님 모양. (기기에 사용자 캐시가 있으면 회원 상태는 처음부터 회원이다.)
 * - 확인 중: 로그인 쿠키가 없으면 손님 모양(확인이 끝나도 손님이다). 쿠키가 있거나 확인 재시도가 소진됐으면 회원 모양
 *   (로그인 회원의 첫 화면을 비우지 않고, 일시 장애로 회원을 손님 처리하지 않는 기존 계약).
 * - 서버·하이드레이션 첫 그림은 회원 모양(쿠키를 모름) → 하이드레이션 뒤 판정. 하단 탭으로 들어온 클라이언트 그림은 첫 프레임부터 판정.
 */
export function useMypageGuestShape(source: string): boolean {
  const membership = useClientMembershipState(source);
  const recoveryFailed = useClientMembershipRecoveryFailed();
  const noSession = useSyncExternalStore(noopSubscribe, readNoSession, serverFalse);
  if (membership.status === "guest") return true;
  if (membership.status === "member") return false;
  return noSession && !recoveryFailed;
}
