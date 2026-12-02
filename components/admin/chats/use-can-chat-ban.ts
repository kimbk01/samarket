"use client";

import { useMemo } from "react";
import { useAdminAccessActor } from "@/components/admin/access/use-admin-route-access";
import { actorMeetsAdminRouteRequirement } from "@/lib/admin/access/admin-route-access";

/**
 * 채팅 이용 제한(걸기·해제) 버튼·선택지 노출 — 서버 `requireChatAdmin`(= `chats` 권한, 최고관리자 통과, 정지 운영자 불가)과
 * 같은 규칙 (최종 감사 A4 · 설계 §6-3 「권한 없으면 숨김」). 셸 `/api/admin/me` 스냅샷만 읽음 — 추가 요청 없음.
 * 확인 중(로딩)에는 숨긴다.
 */
export function useCanChatBan(): boolean {
  const { actor, loading } = useAdminAccessActor();
  return useMemo(
    () => !loading && actor != null && actorMeetsAdminRouteRequirement({ kind: "permission", key: "chats" }, actor),
    [actor, loading]
  );
}
