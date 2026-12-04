import { PillarChatListPendingFold } from "@/components/community-messenger/MessengerHubPendingParts";

/**
 * 주문 채팅 loading — 전체 홈 skeleton 금지. layout 이 이미 pillar enter surface.
 * 화면 자체 대기(목록 화면 loading 단계)·`page.tsx` Suspense 대체 그림과 **같은 부품**(`PillarChatListPendingFold`, `loading-shell` 표식) —
 * 예전에는 제목 막대 + 연한 줄이라 색·여백이 달라 단계마다 모양이 바뀌었다(전체 감사 2026-12-05 T12).
 */
export default function DeliveryChatsLoading() {
  return <PillarChatListPendingFold pillar="delivery" routeLoading />;
}
