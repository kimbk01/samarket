/**
 * 어드민 감사 5단계 PR8 (=A4 · 2026-12-03) — 이벤트 목록을 서비스(`?domain=`)로 거른 뒤 「새로 만들기」가 그 서비스를 넘기고,
 * 편집 화면이 그 값을 기본값으로 쓴다. Client-safe 순수 함수.
 *
 * 이벤트 원장에는 서비스 열이 없다 — 목록 거름과 같은 판정(`admin-event-domain-scope.ts`)에 쓰이는 값만 기본으로 채운다:
 * - 마켓·정보 공유: 배너 노출 자리(`TRADE_HOME` · `COMMUNITY_HOME` → 배너 배포 `config.domain`)
 * - 배달: 이동 유형 「매장」(`cta_type = store`)
 * 관리자가 바꿀 수 있는 첫 값일 뿐 저장을 강제하지 않는다.
 */
import { ADMIN_DOMAIN_SCOPE_QUERY_KEY, normalizeAdminDomainScope, type AdminDomainScope } from "@/lib/admin/list-query/admin-domain-scope-core";
import type { EventBannerPlacement } from "@/lib/platform-promotion-distribution/banner-presentation";

export const PLATFORM_EVENT_NEW_PATH = "/admin/platform-events/new" as const;

export function platformEventNewHref(domain: AdminDomainScope | "" | null | undefined): string {
  const d = normalizeAdminDomainScope(domain);
  return d ? `${PLATFORM_EVENT_NEW_PATH}?${ADMIN_DOMAIN_SCOPE_QUERY_KEY}=${d}` : PLATFORM_EVENT_NEW_PATH;
}

/** 저장 뒤 수정 화면 주소에도 서비스를 남긴다 (노출 설정 기본 자리) */
export function platformEventEditHref(eventId: string, domain: AdminDomainScope | "" | null | undefined): string {
  const d = normalizeAdminDomainScope(domain);
  const base = `/admin/platform-events/${encodeURIComponent(eventId)}`;
  return d ? `${base}?${ADMIN_DOMAIN_SCOPE_QUERY_KEY}=${d}` : base;
}

export type PlatformEventDomainDefaults = {
  /** 새 이벤트의 이동 유형 첫 값 (없으면 기존 기본값) */
  ctaType?: "store";
  ctaTarget?: string;
  /** 배너 노출 자리 첫 값 (저장된 배너 설정이 없을 때만) */
  bannerPlacement?: EventBannerPlacement;
};

export function platformEventDomainDefaults(domain: AdminDomainScope | "" | null | undefined): PlatformEventDomainDefaults {
  const d = normalizeAdminDomainScope(domain);
  if (d === "trade") return { bannerPlacement: "TRADE_HOME" };
  if (d === "community") return { bannerPlacement: "COMMUNITY_HOME" };
  if (d === "delivery") return { ctaType: "store", ctaTarget: "" };
  return {};
}
