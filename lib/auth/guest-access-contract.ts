/**
 * 비회원 둘러보기 · 로그인 유도 계약 — 단일 정의 (Owner 2026-12-01 「승인, 구현 진행」,
 * 설계 `docs/audit/guest-browse-home-first-design-2026-12-01.md` v3).
 *
 * - 행동(GUEST_ACTION_REASON_KEY): 비회원이 누르면 로그인 창이 뜨는 행동과, 그 창에 보이는 이유 한 줄(ko·en 키).
 *   `RequireAuthActionType` 은 이 표에서 나온다 — 새 행동은 여기에 이유 문구와 함께만 추가한다.
 * - 화면(resolveGuestSurface): 비회원에게 열리는 HTML 경로. `public` = 그대로 보임,
 *   `intro_panel` = 화면은 열리고 회원 전용 내용 대신 소개 패널(하단 탭 유지).
 *   proxy 허용 목록(`isGuestPublicBrowsePath`)은 이 판정만 쓴다.
 * - 앱 안 입구는 `requireAuthAction` 하나 → 로그인 창(AuthModal). `/login` 전체 화면은 앱 밖 진입(서버 이동)·로그아웃 직후·
 *   OAuth 복귀 실패에만 쓴다.
 */

import { isSeoLandingPath } from "@/lib/seo/seo-landing-pages";
import { isCommunityHomeSurfacePath, isHomeSurfacePath } from "@/lib/layout/resolve-main-surface";

/** 행동 종류 → 로그인 창 이유 한 줄 (`auth_login_required_body_*`) */
export const GUEST_ACTION_REASON_KEY = {
  community_write: "auth_login_required_body_community_write",
  community_comment: "auth_login_required_body_community_comment",
  community_like: "auth_login_required_body_community_like",
  community_report: "auth_login_required_body_community_report",
  community_bookmark: "auth_login_required_body_community_bookmark",
  /** 정보 공유 키워드 알림 등록 (info-share-read-audit-2026-12-05 §7 · 예전: 「숨기려면」 문구가 뜸) */
  community_keyword_alert: "auth_login_required_body_community_keyword_alert",
  trade_create_item: "auth_login_required_body_trade_create_item",
  trade_favorite: "auth_login_required_body_trade_favorite",
  trade_report: "auth_login_required_body_trade_report",
  trade_buy: "auth_login_required_body_trade_buy",
  trade_chat: "auth_login_required_body_trade_chat",
  messenger_open: "auth_login_required_body_messenger_open",
  messenger_new_chat: "auth_login_required_body_messenger_open",
  friend_add: "auth_login_required_body_friend_add",
  friend_chat: "auth_login_required_body_friend_chat",
  voice_call: "auth_login_required_body_voice_call",
  video_call: "auth_login_required_body_video_call",
  delivery_cart_add: "auth_login_required_body_delivery_order",
  delivery_order: "auth_login_required_body_delivery_order",
  order_chat: "auth_login_required_body_order_chat",
  review_write: "auth_login_required_body_review_write",
  owner_dashboard: "auth_login_required_body_owner_dashboard",
  profile_edit: "auth_login_required_body_profile_edit",
  address_save: "auth_login_required_body_address_save",
  /** 작성자 숨기기·기기 안 관심 태그 등 본인 화면 정리 — 로그인·동의만 (가입 조건 없음, 재감사 L3) */
  content_hide: "auth_login_required_body_content_hide",
  /** 홈 「로그인」 등 이유가 따로 없는 로그인 */
  sign_in: "auth_login_required_body_sign_in",
  /** 사용 중 로그인이 풀림(API 401) — 화면과 무관한 공통 문구 */
  session_expired: "auth_login_required_body_session_expired",
  /** 배달 — 비회원은 주소가 없다: 로그인(가입 마지막 단계 = 대표 주소) 후 배달 화면으로 */
  delivery_address: "auth_login_required_body_delivery_address",
  moim_join: "auth_login_required_body_moim_join",
  moim_create: "auth_login_required_body_moim_create",
  store_favorite: "auth_login_required_body_store_favorite",
  user_block: "auth_login_required_body_user_block",
  order_history: "auth_login_required_body_order_history",
  notifications_open: "auth_login_required_body_notifications_open",
  points_open: "auth_login_required_body_points_open",
  /** 비공개·숨김 등 로그인해야 열리는 글 */
  post_view: "auth_login_required_body_post_view",
  support_inquiry: "auth_login_required_body_support_inquiry",
  /** 게시물 「번역 보기」(정보 공유·마켓) — 로그인만, 가입 조건 없음 (2026-12-04) */
  post_translate: "auth_login_required_body_post_translate",
} as const;

export type GuestActionType = keyof typeof GUEST_ACTION_REASON_KEY;
export type GuestActionReasonKey = (typeof GUEST_ACTION_REASON_KEY)[GuestActionType];

export function guestActionReasonKey(actionType: GuestActionType | null | undefined): GuestActionReasonKey {
  if (actionType && Object.prototype.hasOwnProperty.call(GUEST_ACTION_REASON_KEY, actionType)) {
    return GUEST_ACTION_REASON_KEY[actionType];
  }
  return GUEST_ACTION_REASON_KEY.sign_in;
}

export type GuestSurfaceView = "public" | "intro_panel";

/**
 * 계정 자체 화면 — 비회원에게 보여 줄 데이터가 없어 소개 패널만 (page 최상단에서 비회원이면 회원 화면 부품을 그리지 않는다).
 * 앱 안에서 누르는 입구(알림 종·주문 내역 아이콘)가 로그인 전체 화면으로 가지 않게 한다.
 */
export const GUEST_INTRO_PANEL_EXACT_PATHS = ["/notifications", "/orders/activity", "/mypage/store-orders"] as const;

/** 비회원 소개 패널 경로 */
export function isGuestIntroPanelPath(pathname: string): boolean {
  return (GUEST_INTRO_PANEL_EXACT_PATHS as readonly string[]).includes(stripTrailingSlash(pathname));
}

function stripTrailingSlash(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "");
  return pathname;
}

/**
 * 비회원에게 열리는 화면 판정 — null 이면 회원 전용(proxy 가 로그인 화면으로 보낸다: 앱 밖 직접 진입).
 */
export function resolveGuestSurface(pathname: string): GuestSurfaceView | null {
  // Local Presentation / Banner capability proof harness (NODE_ENV≠production page also gates).
  if (
    process.env.NODE_ENV !== "production" &&
    (pathname === "/dev/promotion-presentation-close" ||
      pathname.startsWith("/dev/promotion-presentation-close/") ||
      pathname === "/dev/promotion-banner-capability" ||
      pathname.startsWith("/dev/promotion-banner-capability/") ||
      pathname === "/dev/admin-promotion-ia" ||
      pathname.startsWith("/dev/admin-promotion-ia/") ||
      pathname === "/dev/promotion-event-operation" ||
      pathname.startsWith("/dev/promotion-event-operation/"))
  ) {
    return "public";
  }

  if (isGuestIntroPanelPath(pathname)) return "intro_panel";

  /** 앱 홈 `/` · `/home` — 비회원도 진입 (홈 설계안 v11 §6) */
  if (isHomeSurfacePath(pathname)) return "public";
  /** Community home hub roots (`/philife` · `/community`) — SSOT */
  if (isCommunityHomeSurfacePath(pathname)) return "public";

  if (pathname === "/community" || pathname.startsWith("/community/")) {
    if (pathname === "/community/my" || pathname.startsWith("/community/my/")) return null;
    if (pathname === "/community/write" || pathname.startsWith("/community/write/")) return null;
    return "public";
  }

  if (pathname === "/philife" || pathname.startsWith("/philife/")) {
    if (pathname === "/philife/my" || pathname.startsWith("/philife/my/")) return null;
    if (pathname === "/philife/write" || pathname.startsWith("/philife/write/")) return null;
    return "public";
  }

  if (pathname === "/market" || pathname.startsWith("/market/")) return "public";
  if (pathname === "/post" || pathname.startsWith("/post/")) return "public";
  if (pathname === "/products" || pathname.startsWith("/products/")) return "public";

  /**
   * 배달 — HTML 은 통과시키고, 비회원 열람 판정은 `DeliveryViewerGuestGate`(화면: 「배달 주소 설정이 필요합니다」 +
   * 로그인 유도) + API `meta.viewer_gate`(목록 비움)가 맡는다 (S-07 · Owner 2026-12-01 「주소 설정 필요 + 로그인 유도」).
   */
  if (pathname === "/stores" || pathname.startsWith("/stores/")) {
    if (pathname === "/stores") return "public";
    if (pathname === "/stores/owner" || pathname.startsWith("/stores/owner/")) return null;
    if (pathname === "/stores/cart" || pathname.startsWith("/stores/cart/")) return "public";
    if (pathname === "/stores/browse" || pathname.startsWith("/stores/browse/")) return "public";
    if (pathname === "/stores/search" || pathname.startsWith("/stores/search/")) return "public";
    if (/^\/stores\/[^/]+\/checkout(?:\/|$)/.test(pathname)) return "public";
    if (/^\/stores\/[^/]+$/.test(pathname)) return "public";
    if (/^\/stores\/[^/]+\/menu(?:\/|$)/.test(pathname)) return "public";
    if (/^\/stores\/[^/]+\/p(?:\/|$)/.test(pathname)) return "public";
    if (/^\/stores\/[^/]+\/info(?:\/|$)/.test(pathname)) return "public";
    if (/^\/stores\/[^/]+\/reviews(?:\/|$)/.test(pathname)) return "public";
    if (/^\/stores\/[^/]+\/cart(?:\/|$)/.test(pathname)) return "public";
    return null;
  }

  if (pathname === "/search" || pathname.startsWith("/search/")) return "public";
  /** QR 친구 추가 웹 페이지 — 휴대폰 카메라로 찍은 사람이 로그인 전에도 연다 (설계안 v3 §3.6 · 시안 I). 사진·이름만 보임 */
  if (pathname.startsWith("/f/")) return "public";
  /**
   * 모임 — 목록(`/moim`, 비회원 = 전체 지역) · 모임 소개(`/moim/[id]`) · 공개 글(`/moim/[id]/posts/[postId]`) 비회원 공개
   * (Owner 2026-12-01 「권장안으로 진행」 — 11-14 G-7·R5 B6 「초대 화면만」 정정). 보이는 범위 = 로그인한 비멤버와 같음
   * (공개 글만·댓글 없음, 읽기 API 6개 `allowGuest`). 가입·만들기·글쓰기·일정·앨범·멤버·설정·관리는 회원 전용.
   */
  if (stripTrailingSlash(pathname) === "/moim") return "public";
  /** 모임 찾기 — 목록 API(`/api/moim?q=`)만 쓴다(비회원 = 전체 지역) */
  if (stripTrailingSlash(pathname) === "/moim/search") return "public";
  if (/^\/moim\/[0-9a-f-]{36}\/?$/i.test(pathname)) return "public";
  if (/^\/moim\/[0-9a-f-]{36}\/posts\/[0-9a-f-]{36}\/?$/i.test(pathname)) return "public";
  /**
   * 초대 랜딩만 비회원 공개 (Owner G-7 2026-11-14 「초대 랜딩만 최소 정보 공개. 가입은 기존 인증·권한 검사」).
   */
  if (/^\/moim\/i\/[^/]+$/.test(pathname)) return "public";
  if (/^\/group\/[^/]+$/.test(pathname)) return "public";
  /** 이벤트 목록·상세 — API 는 이미 공개, 상세에 참여 기능 없음 (Owner 2026-12-01) */
  if (stripTrailingSlash(pathname) === "/events") return "public";
  if (/^\/events\/[^/]+\/?$/.test(pathname)) return "public";
  /** 앱 링크 검증 파일 (apple-app-site-association · assetlinks.json) — Apple·Google 이 로그인 없이 가져간다 */
  if (pathname.startsWith("/.well-known/")) return "public";
  /** 운영자(사업자) 정보 — 개인정보처리방침·비로그인 메뉴가 안내하는 공개 페이지 (App Store 1.5·5.1.1) */
  if (pathname === "/business-info" || pathname.startsWith("/business-info/")) return "public";
  /** 앱 공유 착지 페이지 — 공유받은 사람이 로그인 전에 앱 소개·설치 안내를 본다 (Owner G-1 2026-11-14) */
  if (pathname === "/download") return "public";
  /** 구글 검색 키워드 안내 화면 `/ko/{slug}`·`/en/{slug}` — 등록된 slug 만 (Owner 2026-12-03 · `lib/seo/seo-landing-pages.ts`) */
  if (isSeoLandingPath(pathname)) return "public";
  if (pathname === "/services" || pathname.startsWith("/services/")) return "public";
  if (pathname === "/features" || pathname.startsWith("/features/")) return "public";

  if (pathname === "/mypage" || pathname.startsWith("/mypage/")) {
    if (pathname.startsWith("/mypage/store-orders")) return null;
    if (pathname === "/mypage/notifications" || pathname.startsWith("/mypage/notifications/")) return null;
    if (pathname.startsWith("/mypage/trade/chat")) return null;
    if (pathname.startsWith("/mypage/section/") && pathname.endsWith("/edit")) return null;
    if (pathname.startsWith("/mypage/business")) return null;
    return "public";
  }
  if (pathname === "/my" || pathname.startsWith("/my/")) {
    if (pathname === "/my/notifications" || pathname.startsWith("/my/notifications/")) return null;
    if (pathname.includes("/trade/chat")) return null;
    if (pathname.startsWith("/my/business")) return null;
    if (pathname.includes("store-order-chat")) return null;
    return "public";
  }

  if (pathname === "/community-messenger" || pathname.startsWith("/community-messenger/")) {
    if (pathname.startsWith("/community-messenger/calls/")) return null;
    if (pathname.startsWith("/community-messenger/rooms/")) return null;
    return "public";
  }

  return null;
}
