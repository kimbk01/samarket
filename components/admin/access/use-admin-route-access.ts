"use client";

import { useMemo } from "react";
import { usePathname } from "next/navigation";
import { useAdminShell } from "@/components/admin/AdminShellContext";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import {
  adminAccessActorFromMe,
  resolveAdminRouteActionState,
  type AdminRouteActionState,
} from "@/lib/admin/access/admin-access-ui";
import { canAccessAdminRoute, type AdminRouteAccessActor } from "@/lib/admin/access/admin-route-access";
import { isCommunityScopeAdminPath } from "@/lib/admin/access/admin-permission-scope";

/** 셸의 `/api/admin/me` 스냅샷(추가 요청 없음) → 접근표 actor. */
export function useAdminAccessActor(): { actor: AdminRouteAccessActor | null; loading: boolean } {
  const { adminMe, adminMeLoading } = useAdminShell();
  const actor = useMemo(() => adminAccessActorFromMe(adminMe), [adminMe]);
  return { actor, loading: adminMeLoading };
}

/**
 * 화면 안 쓰기 작업 버튼 판정 — 접근표 `action` 요구 권한 기준 (설계 v4 §4-2 #3).
 * 서버 가드는 그대로이며, 이 훅은 버튼 비활성·사유 표시에만 쓴다.
 */
export function useAdminRouteAction(pathname: string): AdminRouteActionState {
  const { actor, loading } = useAdminAccessActor();
  // 정보 공유 5단계 D7: 정보 공유 화면(`/admin/community/**`)에 그려진 공통 부품은 원본 주소로 물어도 범위 = 정보 공유
  // → `community`(정보 공유 운영) 키를 인정한다. 서버도 그 화면이 보낸 scope=community 로만 같은 키를 인정한다.
  const currentPath = usePathname();
  const scope = isCommunityScopeAdminPath(currentPath) ? "community" : null;
  const { language } = useI18n();
  return useMemo(
    () => resolveAdminRouteActionState({ href: pathname, actor, actorLoading: loading, scope, language }),
    [pathname, actor, loading, scope, language]
  );
}

/**
 * 어드민 감사 7단계 S6 — 권한 없는 버튼은 **숨기지 않고 끈다**. 버튼에 그대로 펼쳐 넣는 속성.
 * 꺼진 이유(「「재무」 권한이 필요합니다.」)는 `title`·`aria-description` 으로 보인다. 판정 중(loading)에도 끈다.
 * (열 수 없는 화면으로 가는 **링크**는 `useCanOpenAdminRoute` 로 숨긴다 — 2단계 PM4 그대로.)
 */
export type AdminWriteGuardButtonProps = {
  disabled: boolean;
  title: string | undefined;
  "aria-description": string | undefined;
  "data-admin-permission-denied": "1" | undefined;
};

export function adminWriteGuardButtonProps(state: AdminRouteActionState): AdminWriteGuardButtonProps {
  const denied = !state.allowed && !state.loading;
  return {
    disabled: !state.allowed,
    title: denied ? (state.reason ?? undefined) : undefined,
    "aria-description": denied ? (state.reason ?? undefined) : undefined,
    "data-admin-permission-denied": denied ? "1" : undefined,
  };
}

/**
 * 재감사 S-2 (H-4): 쓰기 함수 맨 앞에서 부르는 권한 확인 — 권한이 없으면 사유 입력·확인창 **전에** 이유를 알리고 멈춘다
 * (예전에는 사유까지 쓴 뒤 서버 403). 접근표 `action` 요구 권한 = 서버 가드와 같은 키.
 */
export function useAdminWriteGuard(
  pathname: string
): AdminRouteActionState & { guard: () => boolean; buttonProps: AdminWriteGuardButtonProps } {
  const state = useAdminRouteAction(pathname);
  const { t } = useI18n();
  return useMemo(
    () => ({
      ...state,
      buttonProps: adminWriteGuardButtonProps(state),
      guard: () => {
        if (state.allowed) return true;
        if (!state.loading) void dibayAlert({ title: state.reason ?? t("admin_access_no_permission_for_action") });
        return false;
      },
    }),
    [state, t]
  );
}

/**
 * 이 관리자가 그 화면을 열 수 있는가 — 열 수 없는 화면으로 가는 링크를 숨길 때(어드민 감사 2단계 PM4: 감사 기록 = 최고관리자).
 * 셸 스냅샷을 읽는 중이면 false(링크를 잠깐 숨김 — 막힌 화면으로 보내지 않게).
 */
export function useCanOpenAdminRoute(href: string): boolean {
  const { actor } = useAdminAccessActor();
  return useMemo(() => (actor ? canAccessAdminRoute(href, actor) : false), [href, actor]);
}
