/**
 * 어드민 재감사 v2 §4-3 — 관리자 읽기 API 가드: **그 API 를 부르는 화면의 권한표 줄과 같은 판정** (서버 전용).
 *
 * `requireAdminReadFor("/api/admin/…")`:
 *   ① `requireAdminApiActor` (로그인·관리자·정지 확인)
 *   ② 등록부 `ADMIN_READ_API_SCREENS[api]` 의 화면 중 하나라도 열 수 있으면 통과 (화면 ⊂ API — 화면은 열리는데 읽기 403 이 없게)
 *   ③ 아니면 403 `forbidden_screen_read`
 * 셸 공통(`ADMIN_READ_API_COMMON`)·화면 없음(`ADMIN_READ_API_NO_SCREEN`)은 ① 만.
 * 등록부에 없는 주소는 개발 실수 — 막는다(500 대신 403 로 안전하게).
 */
import "server-only";
import { NextResponse } from "next/server";
import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import {
  ADMIN_READ_API_COMMON,
  ADMIN_READ_API_NO_SCREEN,
  ADMIN_READ_API_SCREENS,
} from "@/lib/admin/access/admin-read-api-registry";
import {
  actorMeetsAdminRouteRequirement,
  adminRouteScopeOf,
  communityScopeGrantsRequirement,
  resolveAdminRouteAccess,
  type AdminRouteAccessActor,
} from "@/lib/admin/access/admin-route-access";

/** 화면 경로의 동적 칸(`[id]`)을 판정용 값으로 바꾼다 — 권한표는 접두로 맞춘다. */
function screenHref(screen: string): string {
  return screen.replace(/\[[^\]]+\]/g, "x");
}

/** 등록부 판정 — 순수 함수(시험용). null = 등록부에 없음. */
export function adminReadApiAllowed(api: string, actor: AdminRouteAccessActor): boolean | null {
  if (ADMIN_READ_API_COMMON[api] || ADMIN_READ_API_NO_SCREEN[api]) return true;
  const screens = ADMIN_READ_API_SCREENS[api];
  if (!screens) return null;
  return screens.some((s) => {
    const href = screenHref(s);
    const { requirement } = resolveAdminRouteAccess(href);
    return (
      actorMeetsAdminRouteRequirement(requirement, actor) ||
      communityScopeGrantsRequirement(requirement, actor, adminRouteScopeOf(href))
    );
  });
}

type AdminActorResult = Awaited<ReturnType<typeof requireAdminApiActor>>;

export async function requireAdminReadFor(api: string): Promise<AdminActorResult> {
  const base = await requireAdminApiActor();
  if (!base.ok) return base;
  const verdict = adminReadApiAllowed(api, {
    role: base.actor.role,
    permissions: base.actor.permissions,
    // 정지된 운영자는 ① 에서 이미 막힌다(AD-07)
  });
  if (verdict === true) return base;
  return {
    ok: false,
    response: NextResponse.json({ ok: false, error: "forbidden_screen_read" }, { status: 403 }),
  };
}
