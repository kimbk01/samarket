/**
 * 접근표(`admin-route-access.ts`)를 UI 에 연결하는 순수 함수 (설계 v4 §4-2 · §4-3, F2).
 *
 * 원칙: 메뉴 노출 = 서버 권한. 여기서는 **서버가 이미 강제하는 권한을 화면에 반영만** 한다
 * (사이드바·바로가기 숨김 / 페이지 접근 거부 패널 / 쓰기 버튼 비활성). 권한을 새로 만들거나 줄이지 않는다.
 *
 * actor 가 없을 때(/me 실패·로컬 테스트 역할) 는 기존 동작(역할 필터만)을 유지한다 — 최종 판정은 서버 가드.
 * Client-safe (서버 모듈 import 없음).
 */

import type { AdminMenuItem } from "@/components/admin/admin-menu";
import type { AdminMeSnapshot } from "@/lib/admin-auth/admin-me-context";
import {
  actorMeetsAdminRouteRequirement,
  adminRouteScopeOf,
  canAccessAdminRoute,
  communityScopeGrantsRequirement,
  resolveAdminRouteAccess,
  type AdminRouteAccessActor,
  type AdminRouteRequirement,
} from "@/lib/admin/access/admin-route-access";
import type { CommunityAdminArea } from "@/lib/admin/community-admin/community-admin-permissions";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import type { AdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import type { AppLanguageCode } from "@/lib/i18n/config";

/** `/api/admin/me` 스냅샷 → 접근표 actor. 스냅샷이 없으면 null (기존 동작 유지). */
export function adminAccessActorFromMe(
  me:
    | (Pick<AdminMeSnapshot, "role" | "permissions"> & { accountSuspended?: boolean })
    | null
    | undefined
): AdminRouteAccessActor | null {
  if (!me) return null;
  return {
    role: me.role,
    permissions: me.permissions ?? [],
    accountSuspended: me.accountSuspended === true,
  };
}

/**
 * 접근표로 메뉴 트리를 거른다 — 열 수 없는 leaf 를 숨기고, 비게 된 섹션·워크스페이스를 뺀다.
 * 역할 필터(`filterMenuByRole`)와 함께 쓴다 (순서 무관, 둘 다 순수 필터).
 */
export function filterAdminMenuByAccess(
  menu: readonly AdminMenuItem[],
  actor: AdminRouteAccessActor
): AdminMenuItem[] {
  function filter(items: readonly AdminMenuItem[]): AdminMenuItem[] {
    const out: AdminMenuItem[] = [];
    for (const item of items) {
      const pathAllowed = !item.path || canAccessAdminRoute(item.path, actor);
      if (item.children?.length) {
        const children = filter(item.children);
        if (children.length > 0) {
          out.push({ ...item, children });
        } else if (item.path && pathAllowed) {
          out.push({ ...item, children: undefined });
        }
        continue;
      }
      if (!item.path || pathAllowed) {
        out.push(item);
        continue;
      }
      const fallback = item.fallbackPaths?.find((p) => canAccessAdminRoute(p, actor));
      if (fallback) out.push({ ...item, path: fallback });
    }
    return out;
  }
  return filter(menu);
}

export type AdminPageGateDecision = "allow" | "deny" | "loading";

/**
 * 현재 화면을 보여 줄지 판정.
 * - actor 있음: 표의 요구 권한 충족 → allow, 아니면 deny (접근 거부 패널).
 * - actor 로딩 중: any_admin 화면은 allow, 그 밖은 loading (403 날 API 를 미리 부르지 않게).
 * - actor 없음(로딩 끝): allow — 서버 가드가 최종 판정 (UI 가 권한을 새로 막지 않는다).
 */
export function decideAdminPageGate(input: {
  href: string;
  actor: AdminRouteAccessActor | null;
  actorLoading: boolean;
}): AdminPageGateDecision {
  const { requirement } = resolveAdminRouteAccess(input.href);
  if (input.actor) {
    return canAccessAdminRoute(input.href, input.actor) ? "allow" : "deny";
  }
  if (input.actorLoading && requirement.kind !== "any_admin") return "loading";
  return "allow";
}

/** 권한 이름 문구 키 — 관리자 계정 화면(`admin-permissions-label-i18n.ts`)과 같은 키(`admin_perm_*`). */
const PERMISSION_LABEL_KEY: Record<AdminPermissionKey, MessageKey> = {
  users: "admin_perm_users",
  users_edit_membership: "admin_perm_users_edit_membership",
  regions: "admin_perm_regions",
  products: "admin_perm_products",
  boards: "admin_perm_boards",
  post_write: "admin_perm_post_write",
  comment_write: "admin_perm_comment_write",
  product_edit: "admin_perm_product_edit",
  business: "admin_perm_business",
  jobs: "admin_perm_jobs",
  real_estate: "admin_perm_real_estate",
  used_car: "admin_perm_used_car",
  chats: "admin_perm_chats",
  reviews: "admin_perm_reviews",
  reports: "admin_perm_reports",
  support: "admin_perm_support",
  moim: "admin_perm_moim",
  community: "admin_perm_community",
  ads: "admin_perm_ads",
  point: "admin_perm_point",
  finance: "admin_perm_finance",
  settings: "admin_perm_settings",
  manage: "admin_perm_manage",
  dev: "admin_perm_dev",
  create_admin: "admin_perm_create_admin",
};

const COMMUNITY_AREA_LABEL_KEY: Record<CommunityAdminArea, MessageKey> = {
  content: "admin_access_area_content",
  moderation: "admin_access_area_moderation",
  promotion: "admin_access_area_promotion",
  points: "admin_access_area_points",
  read: "admin_access_area_read",
  moim: "admin_access_area_moim",
};

/**
 * 쓰기 작업이 막힌 이유 — 버튼 꺼짐 이유 공용 함수 (설계 §4 「○○ 권한이 필요합니다」 · 2026-11-07).
 * 권한 키 원문(`ads` 등)을 보이지 않고 권한 이름(「광고/노출」)으로 쓴다. 기본 한국어.
 */
export function describeAdminRequirementDenial(
  requirement: AdminRouteRequirement,
  language: AppLanguageCode = "ko"
): string {
  switch (requirement.kind) {
    case "super_admin":
      return translate(language, "admin_access_need_super_admin");
    case "permission":
      return translate(language, "admin_access_need_permission", {
        perm: translate(language, PERMISSION_LABEL_KEY[requirement.key]),
      });
    case "any_permission":
      return translate(language, "admin_access_need_permission", {
        perm: requirement.keys.map((k) => translate(language, PERMISSION_LABEL_KEY[k])).join(" · "),
      });
    case "domain":
      if (requirement.guard === "community" && requirement.area === "promotion") {
        return translate(language, "admin_access_need_community_promotion");
      }
      if (requirement.guard === "community") {
        return translate(language, "admin_access_need_community_area", {
          area: translate(language, COMMUNITY_AREA_LABEL_KEY[requirement.area]),
        });
      }
      if (requirement.guard === "chat") return translate(language, "admin_access_need_chat");
      return translate(language, "admin_access_need_admin");
    case "any_admin":
      return translate(language, "admin_access_need_admin");
  }
}

export type AdminRouteActionState = {
  allowed: boolean;
  /** 막혔을 때만 — 짧은 사유 (권한 이름 키 `admin_perm_*` · 화면 언어) */
  reason: string | null;
  /** actor 로딩 중이라 아직 판정하지 못함 (allowed=false) */
  loading: boolean;
};

/** 화면 안 쓰기 작업(`action`) 허용 여부. actor 가 없으면(로딩 끝) 서버 가드에 맡긴다. */
export function resolveAdminRouteActionState(input: {
  href: string;
  actor: AdminRouteAccessActor | null;
  actorLoading: boolean;
  /** 정보 공유 5단계 D7: 정보 공유 화면(`/admin/community/**`) 안에서 원본 주소로 묻는 공통 부품 — `community` 키 인정 */
  scope?: AdminPermissionScope | null;
  /** 어드민 감사 7단계 S6 — 꺼진 버튼 이유 문구 언어(현재 화면 언어). 기본 한국어. */
  language?: AppLanguageCode;
}): AdminRouteActionState {
  const { actionRequirement } = resolveAdminRouteAccess(input.href);
  if (input.actor) {
    const allowed =
      actorMeetsAdminRouteRequirement(actionRequirement, input.actor) ||
      communityScopeGrantsRequirement(actionRequirement, input.actor, input.scope ?? adminRouteScopeOf(input.href));
    return {
      allowed,
      reason: allowed ? null : describeAdminRequirementDenial(actionRequirement, input.language ?? "ko"),
      loading: false,
    };
  }
  if (input.actorLoading && actionRequirement.kind !== "any_admin") {
    return { allowed: false, reason: null, loading: true };
  }
  return { allowed: true, reason: null, loading: false };
}
