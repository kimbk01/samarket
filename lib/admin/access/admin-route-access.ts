/**
 * Admin 단일 접근표 (설계 v4 §4-3) — 경로 → 화면을 여는 데 필요한 권한.
 *
 * 이 표는 **현재 서버가 실제로 강제하는 권한**을 그대로 옮긴 것이다 (새 제한을 만들지 않는다):
 * - 화면 요구 권한(`requirement`) = 그 화면이 처음 불러오는 조회 API(GET)의 가드.
 *   조회는 전원·쓰기는 권한 키인 화면은 `any_admin` + `action`(쓰기 가드)로 적는다.
 * - 내부 운영 도구(ops-*·qa-board 등) = super_admin (F0 — API `requireSuperAdmin` + 페이지 `SuperAdminOnlyPageGate`).
 * - 거래 = 활성 관리자 전원(O-2, `requireTradeAdmin`) · 커뮤니티 = 영역별 키(`requireCommunityAdmin(area)`) ·
 *   채팅 = `chats` 키, 단 거래 채팅은 전원(`requireTradeChatAdmin`)·배달 주문 채팅은 `chats|business`.
 * - 정지된 관리자 계정 차단(거래·거래 채팅·커뮤니티 홍보)은 서버 가드와 같은 규칙으로 표에도 반영한다
 *   (`accountSuspended` = `/api/admin/me` · 최고관리자 제외). 최종 판정은 서버 가드.
 *
 * R2 정렬(Owner 승인 2026-10-30): 같은 업무 = 모든 진입점에서 같은 서버 권한 키. 예외로 화면이 조회 API 보다 강한 곳
 * (IA-06 최고관리자 메뉴 화면: runtime-health·delivery-release-gate·system/data-reset)은 메뉴 노출과 맞춘다.
 *
 * 규칙은 위에서부터 첫 일치가 이긴다(구체적인 경로를 먼저). 접두사 일치는 경로 조각 경계 기준
 * (`/admin/ops-knowledge` 는 `/admin/ops-knowledge-graph` 와 일치하지 않음). `query` 가 있으면 쿼리 값도 같아야 한다.
 * 표에 없는 경로는 `matched: false` + any_admin (사이드바 메뉴 leaf 는 전부 표에 있어야 한다 — 테스트가 강제).
 *
 * 사용처(F2 에서 연결): 사이드바·바로가기 숨김 / `app/admin/layout` 접근 거부 패널 / API 가드 계약 테스트.
 * Client-safe (서버 모듈 import 없음).
 */

import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";
import { isPrivilegedAdminRole, normalizeAdminRole } from "@/lib/auth/admin-policy";
import {
  communityAreaAllowed,
  type CommunityAdminArea,
} from "@/lib/admin/community-admin/community-admin-permissions";
import {
  hasCommunityScopePermission,
  isCommunityScopeAdminPath,
  type AdminPermissionScope,
} from "@/lib/admin/access/admin-permission-scope";

export type AdminChatAccessScope =
  /** 전체·일반·그룹·통화·신고·성능 — `requireChatAdmin` (`chats`) */
  | "chats"
  /** 거래 채팅 — `requireTradeChatAdmin` (활성 관리자 전원, O-2) */
  | "trade"
  /** 배달 주문 채팅 — `chats` 또는 `business` */
  | "store_order";

export type AdminRouteRequirement =
  | { kind: "any_admin" }
  | { kind: "permission"; key: AdminPermissionKey }
  /** 여러 키 중 하나 — 한 화면에 표마다 다른 쓰기 권한이 섞일 때(자리·순서). 실제 저장은 서버가 표마다 판정 (광고 설계 v4 · 2026-12-01) */
  | { kind: "any_permission"; keys: readonly AdminPermissionKey[] }
  | { kind: "super_admin" }
  | { kind: "domain"; guard: "trade" }
  | { kind: "domain"; guard: "community"; area: CommunityAdminArea }
  | { kind: "domain"; guard: "chat"; scope: AdminChatAccessScope };

export type AdminRouteAccessRule = {
  /** `/admin/...` (쿼리·해시 없음) */
  path: string;
  /** true 면 경로가 정확히 같을 때만 */
  exact?: boolean;
  /** 지정한 쿼리 값이 모두 같을 때만 */
  query?: Readonly<Record<string, string>>;
  requirement: AdminRouteRequirement;
  /** 화면 안 쓰기 작업의 가드가 화면 요구 권한보다 강할 때 (버튼 노출 판단용) */
  action?: AdminRouteRequirement;
};

export type AdminRouteAccessActor = {
  /** 유효 관리자 역할 (`super_admin`·`master`·`admin` …) */
  role: string | null | undefined;
  permissions: readonly string[];
  /** 정지된 운영자 (서버 `/api/admin/me.accountSuspended`) — 거래·거래 채팅·커뮤니티 홍보 불가 (`requireTradeAdmin`·`requireTradeChatAdmin`·`requireCommunityAdmin("promotion")` 과 같은 규칙) */
  accountSuspended?: boolean;
};

const ANY: AdminRouteRequirement = { kind: "any_admin" };
const SUPER: AdminRouteRequirement = { kind: "super_admin" };
const TRADE: AdminRouteRequirement = { kind: "domain", guard: "trade" };
const perm = (key: AdminPermissionKey): AdminRouteRequirement => ({ kind: "permission", key });
const community = (area: CommunityAdminArea): AdminRouteRequirement => ({ kind: "domain", guard: "community", area });
const chat = (scope: AdminChatAccessScope): AdminRouteRequirement => ({ kind: "domain", guard: "chat", scope });

/** 활성 관리자 전원 — 조회 API 가 `requireAdminApiUser`·`isRouteAdmin`·`requireAdminApiActor` 인 화면. */
const ANY_ADMIN_PREFIXES = [
  "/admin/advertising",
  "/admin/app",
  "/admin/categories",
  "/admin/customer-platform",
  "/admin/delivery",
  "/admin/delivery-operations",
  /** 5-F 배달 화면 구성 허브 — 조회 = 홈 선반·업종 정책·광고 현황 GET (isRouteAdmin·requireAdminApiUser) */
  "/admin/delivery-screens",
  "/admin/docs",
  "/admin/inbox",
  "/admin/menus",
  "/admin/messenger",
  "/admin/my",
  "/admin/order-notifications",
  /** 어드민 감사 4단계: 옛 프로모션 홈(이동 화면 → /admin/advertising, 관리자 전원) · 하위 앱 진입 화면은 아래 규칙 그대로 */
  "/admin/platform-promotion",
  "/admin/promoted-items",
  "/admin/store-inquiries",
  "/admin/store-payment-events",
] as const;

export const ADMIN_ROUTE_ACCESS_RULES: readonly AdminRouteAccessRule[] = [
  { path: "/admin", exact: true, requirement: ANY },

  // ── 플랫폼 시스템 (감사 v3 2026-12-02: 내부 도구 24·옛 시스템 상태·긴급 조치 화면은 코드 삭제)
  { path: "/admin/system/data-reset", requirement: SUPER },
  /** 어드민 감사 8단계 R1 — 보관 기간 (API system/data-retention = requireSuperAdmin) */
  { path: "/admin/system/data-retention", requirement: SUPER },
  /** Apple 인앱 결제 검토 — 지급 재처리·환불 회수 (API = requireSuperAdmin) */
  { path: "/admin/apple-iap", requirement: SUPER },
  { path: "/admin/runtime-health", requirement: SUPER },
  { path: "/admin/delivery-release-gate", requirement: SUPER },
  { path: "/admin/store-fee-policies", requirement: ANY, action: SUPER },
  /** 수수료 무료·감면 — 조회 GET `/api/admin/fee-reliefs` = 활성 관리자, 쓰기 = requireSuperAdmin */
  { path: "/admin/store-fee-reliefs", requirement: ANY, action: SUPER },

  // ── 회원 · 신고 · 설정
  // 휴대폰 인증 운영 — 조회·갱신 API `users/phone-verification/ops*` = requireAdminPermission("settings")
  { path: "/admin/users/phone-verification", requirement: perm("settings") },
  // 감사 v3 결정 3 (2026-12-02): CREW REP 정책 안내 — 읽기 전용 · 모든 관리자 (옛 설정관리 탭과 같은 범위)
  { path: "/admin/users/crew-rep-policy", requirement: ANY },
  // 재감사 v2 §4-5 (2026-12-04): 연락처 동기화 운영 설정 — 조회 = GET contacts-settings(isRouteAdmin, 전원) ·
  //   저장 PUT·지금 복구 POST(`contacts-recover`) = requireSuperAdmin. 아래 `/admin/messenger` 전원 접두보다 먼저.
  { path: "/admin/messenger/contacts", requirement: ANY, action: SUPER },
  { path: "/admin/users", requirement: perm("users") },
  { path: "/admin/push-devices", requirement: perm("users") },
  // 관리자 계정·권한 (F3) — 조회 `staff/memberships` · 변경 `staff`·`users/[id]/privilege` 모두 requireSuperAdmin
  { path: "/admin/staff", requirement: SUPER },
  // 어드민 감사 2단계 PM4 (2026-12-03): 감사 기록(이전·이후 값) = 최고관리자만 (API audit-logs GET = requireSuperAdmin)
  { path: "/admin/audit-logs", requirement: SUPER },
  // 제재 기록 — 회원·권한 워크스페이스 화면 = 회원 키 `users` (설계 v4 §4 권한 표). 조회 API 도 같은 키.
  { path: "/admin/reports/log", requirement: perm("users") },
  { path: "/admin/reports", requirement: perm("reports") },
  // DIPICK 어드민 감사 v2 매장-10 (2026-12-02): 매장·상품 신고 보기(GET)·처리(PATCH) = 같은 business 키.
  { path: "/admin/store-reports", requirement: perm("business") },
  // RS-04: 고객지원 = support 키 (`/api/admin/support/cases*` GET·PATCH) — 중앙·거래·커뮤니티 문의 화면 공통
  { path: "/admin/support", requirement: perm("support") },
  // IA-02/J-6: 회원 혜택 정책 — 쓰기 API(POST·PATCH) = users 키
  { path: "/admin/member-benefits", requirement: perm("users") },
  // 피드·노출 정책 화면 3개(홈 피드·맞춤 피드·노출 점수)는 앱이 읽지 않아 삭제 — 옛 주소는 next.config 이동 (어드민 감사 9단계 L2 · 결정 3)
  // IA-01 (J-2b ②): 푸시 캠페인 실제 발송·예약·재개 = manage 키. 초안 작성·본인 테스트 발송은 전원.
  { path: "/admin/notifications", requirement: ANY, action: perm("manage") },
  { path: "/admin/settings/auth", requirement: perm("settings") },
  // G-18 (Owner 승인 2026-10-30): 앱 공통 설정 쓰기 = settings 키 — 조회는 전원 그대로.
  // API: startup-config PUT·upload-image /
  //      main-bottom-nav PUT·DELETE / app-business-info POST·[id] PATCH = requireAdminPermission("settings")
  { path: "/admin/settings/startup-config", requirement: ANY, action: perm("settings") },
  // 플랫폼 감사 v3 §3-7 · 결정 2 (Owner 「권장안대로 진행」 2026-12-02): OS 시작 화면·첫 진입 화면 한 화면 = settings 키 하나.
  // API: os-launch PUT·logo = requireAdminPermission("settings") · startup-config PUT = settings
  { path: "/admin/platform-promotion/os-start", requirement: ANY, action: perm("settings") },
  // 인트로 = 광고 종류 (광고 SSOT §4) — API launch-intro PUT·DELETE·publish·state·upload = requireAdminPermission("ads")
  { path: "/admin/platform-promotion/intro", requirement: ANY, action: perm("ads") },
  // 앱 진입 어드민 v3 §B 「한눈에 보기」: 조회 전용 (GET /api/admin/app-entry/overview = requireAdminApiUser) · 쓰기 없음
  { path: "/admin/platform-promotion/entry", requirement: ANY },
  { path: "/admin/menus/main-bottom-nav", requirement: ANY, action: perm("settings") },
  // 홈 구성 (Owner 「구현 시작」 2026-11-09): 조회 전원 · 저장 = settings (API PUT /api/admin/home-layout)
  { path: "/admin/menus/home-layout", requirement: ANY, action: perm("settings") },
  { path: "/admin/app/business", requirement: ANY, action: perm("settings") },
  // 플랫폼 감사 v3 §3-10: 회원 공지 쓰기·숨기기·보관·삭제 = settings (API app-notices POST·PATCH·DELETE, 사장님 대상은 business)
  { path: "/admin/app/notices", requirement: ANY, action: perm("settings") },
  // 어드민 감사 2단계 PM9 (2026-12-03): 일반 설정 저장 = settings (API app-settings PUT) — 조회는 전원
  { path: "/admin/settings", requirement: ANY, action: perm("settings") },
  // 어드민 감사 2단계 PM6 (2026-12-03): 앱 버전·강제 업데이트 저장 = settings (API app-meta PUT)
  { path: "/admin/app/meta", requirement: ANY, action: perm("settings") },
  { path: "/admin/app/legal/member-consents", requirement: perm("users") },
  { path: "/admin/app/legal", requirement: ANY, action: perm("settings") },
  { path: "/admin/commerce-settings", requirement: ANY, action: perm("business") },

  // ── 포인트 (point 키)
  { path: "/admin/point-charges", requirement: perm("point") },
  // 어드민 감사 2단계 PM14 (2026-12-03): 수동 지급 = API point-executions/reward requireSuperAdmin — 버튼도 최고관리자만
  { path: "/admin/point-executions", requirement: perm("point"), action: SUPER },
  // 2단계 PM14: 포인트 만료 「실행」 = API point-expire/run requireSuperAdmin. 정책 수정은 point 그대로라 실행 버튼만 이 판정용 경로로 묻는다
  { path: "/admin/points/expire/run", requirement: SUPER },
  { path: "/admin/point-plans", requirement: perm("point") },
  { path: "/admin/point-policies", requirement: perm("point") },
  { path: "/admin/points", requirement: perm("point") },

  // ── 정산·재무 (business 키)
  // 어드민 감사 2단계 PM13 (2026-12-03): 백업 보관 기록 = 최고관리자만 (API finance/archive = requireSuperAdmin) — /admin/finance 규칙보다 먼저
  { path: "/admin/finance/archive", requirement: SUPER },
  // 어드민 감사 2단계 PM1 (2026-12-03): 돈이 오가는 버튼 판정용 경로(화면 없음) — 상품권 정산 지급·정정·환율 정책·수수료 게이트.
  // 화면 열기는 각 화면 규칙(business) 그대로, 처리 함수 앞에서 이 경로로 묻는다(`useAdminWriteGuard`). 서버 = requireAdminPermission("finance")
  { path: "/admin/finance/money-actions", requirement: perm("finance") },
  { path: "/admin/finance", requirement: perm("business") },
  { path: "/admin/gift-certificates", requirement: perm("business") },
  // 플랫폼 감사 v3 §3-3·3-5: 쿠폰 운영·기획 프로모션 — 조회 전원 · 승인·발행·등록·노출 중지 = business (API 가드와 같음)
  { path: "/admin/store-coupon-control", requirement: ANY, action: perm("business") },
  { path: "/admin/store-discovery", requirement: ANY, action: perm("business") },
  { path: "/admin/store-settlements", requirement: perm("business") },
  // v4 W1 API-07 — 배달 주문 관리(목록·상세·이력·내보내기 = 구매자 연락처·주소 PII) 조회 API = business 키.
  { path: "/admin/store-orders", requirement: perm("business") },
  { path: "/admin/stores/orders", requirement: perm("business") },
  // IA-07/AD-06: 조회는 전원, 쓰기(입점 심사·매장 PATCH·일괄·광고 조치) = business 키
  // 매장 입점 계약 목록 `/admin/stores/partner-agreements` (2026-11-10) 은 아래 `/admin/stores` 규칙을 그대로 따른다
  // 매장 공지 `/admin/stores/owner-notices` (설계 v3.2 §3-4, 2026-11-10) 도 아래 `/admin/stores` 규칙 그대로
  // (조회 전원 = GET /api/admin/stores/owner-notices · 작성/수정 = `/api/admin/app-notices` 사장님 대상 business 키 · 알림 = 최고관리자)
  // (조회 전원 · 무료 종료일 수정 = 매장 PATCH business — 목록 화면에는 쓰기 버튼 없음)
  { path: "/admin/stores", requirement: ANY, action: perm("business") },
  { path: "/admin/business", requirement: ANY, action: perm("business") },
  // AD2-09 (2026-11-07): 비즈니스 캐시 충전 대기열 — 화면 = 조회 API(`business-cash-charges` GET = business) 같은 키
  // 어드민 감사 2단계 PM1 (2026-12-03): 캐시 충전 승인·반려 = finance (예전 point 키도 인정) — 조회는 business 그대로
  { path: "/admin/delivery-ads/cash-charges", requirement: perm("business"), action: perm("finance") },
  { path: "/admin/delivery-ads", requirement: ANY, action: perm("business") },

  // ── 광고·홍보 콘텐츠 쓰기 (IA-04 K-2 · G-18, Owner 승인 2026-10-30) = ads 키 — 조회는 전원 그대로.
  // API: feed-ads POST·[id] PATCH·upload / platform-popup-campaigns POST·[id] PATCH·transition·copy·
  //      creative·bulk-delete-draft / platform-events POST·[id] PATCH·distribution PUT·upload-image / banners POST·[id] PATCH·DELETE
  //      = requireAdminPermission("ads"). 광고 워크스페이스(/admin/advertising) 조치는 계열별 키 — `advertisingWorkspaceFamilyActionRequirement`.
  { path: "/admin/feed-ads", requirement: ANY, action: perm("ads") },
  // 옛 광고 신청 목록·상세 = 광고 승인 대기로 이동만 (2026-12-05 상세 화면·쓰기 API 삭제 — 쓰기 없음)
  { path: "/admin/ad-applications", requirement: ANY },
  // 사장님 팝업 신청 승인·반려 = `platform-popup-requests/[id]/actions` (business) — 캠페인 규칙보다 먼저
  { path: "/admin/platform-popup/requests", requirement: ANY, action: perm("business") },
  { path: "/admin/platform-popup", requirement: ANY, action: perm("ads") },
  { path: "/admin/platform-events", requirement: ANY, action: perm("ads") },
  // 재감사 D-5: 서버 쓰기 가드와 같은 키 — 조회는 전원 그대로
  //   사장님 이벤트 신청 심사 = `platform-event-owner-requests/[id]/actions` (business, 사장님 팝업 신청 심사와 같음)
  //   (옛 직접 팝업 만들기·배달 홈 상단 배너 순서 API 는 부르는 화면이 없어 삭제 — 어드민 감사 9단계 재감사)
  { path: "/admin/platform-event-owner-requests", requirement: ANY, action: perm("business") },
  { path: "/admin/advertising/direct/popup", requirement: ANY, action: perm("ads") },
  // 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4) — 광고·배너 10개 메뉴 + 광고 상세.
  //   광고 현황·전체 광고·상세 조회 = 활성 관리자 전원(`/api/admin/ads-console/list|item` = requireAdminApiUser) ·
  //   상세 조치 = ads 키(`/api/admin/ads-console/action` · 배달 광고·매장 팝업은 그 처리기가 business 키 — 공통 조치 API 와 같다).
  //   제재·결제·환불 내역 조회 API = ads 키(`ads-console/sanctions/restrictions` · `ads-console/payments`).
  //   그 밖(승인 대기·광고 등록·상품·가격·광고 이력)은 위 `/admin/advertising` 접두(전원) — 쓰기는 각 기존 API 가드.
  // 충전 승인 (재감사 v2 §4-3·§6-d · 2026-12-04): 화면 열람 = 목록 조회 API 와 같은 키 = 처리 대기 칸 권한.
  //   포인트 탭 `/api/admin/point-charges` GET = point(user_charges 칸) · Cash 탭 `/api/admin/business-cash-charges` GET = business(cash_charges 칸) ·
  //   「전체」 탭은 두 목록을 함께 읽는다 → 둘 중 하나. 예전엔 `/admin/advertising` 접두(전원)라 칸 숫자를 못 보는 관리자도 화면이 열렸다.
  { path: "/admin/advertising/charges", query: { charge: "point" }, requirement: perm("point") },
  { path: "/admin/advertising/charges", query: { charge: "cash" }, requirement: perm("business") },
  { path: "/admin/advertising/charges", requirement: { kind: "any_permission", keys: ["point", "business"] } },
  { path: "/admin/advertising/ads", requirement: ANY, action: perm("ads") },
  { path: "/admin/advertising/sanctions", requirement: perm("ads") },
  { path: "/admin/advertising/payments", requirement: perm("ads") },
  // 자리·순서 (광고 설계 v4 6-7 · 2026-12-01): DIPICK 순서 = business · 피드 배너·팝업·당김·인트로·이벤트 = ads · 홈 배너(홈 구성) = settings —
  // 버튼은 셋 중 하나면 켜고, 저장은 서버가 표(자리)마다 판정한다.
  { path: "/admin/advertising/placements", requirement: ANY, action: { kind: "any_permission", keys: ["business", "ads", "settings"] } },
  // 옛 「라운지 배너 자리」 — 광고 설계 v4 (2026-12-01): 자리·순서로 넘기는 주소만 (상한 저장 PATCH = ads 는 자리·순서 화면에서)
  { path: "/admin/advertising/lounge-slots", requirement: ANY },
  // 재감사 S-2 (H-4): 화면 쓰기 버튼도 서버 가드와 같은 키 — PTR 띠(`platform-popup-campaigns` = ads) · 피드 배너 상품 PATCH(ads) ·
  //   회원 피드 배너 신청 처리 PATCH(ads) · 프로모션 배너 정지(`platform-events/[id]/distribution` PUT = ads)
  { path: "/admin/ptr-reveal-ads", requirement: ANY, action: perm("ads") },
  { path: "/admin/feed-ad-products", requirement: ANY, action: perm("ads") },
  { path: "/admin/feed-ad-requests", requirement: ANY, action: perm("ads") },
  { path: "/admin/platform-promotion/banners", requirement: ANY, action: perm("ads") },
  { path: "/admin/my/banners", requirement: ANY, action: perm("ads") },

  // ── 거래 (O-2: 활성 관리자 전원)
  // RS-04: 거래 문의 = 중앙 고객지원과 같은 support 키
  { path: "/admin/trade/support", requirement: perm("support") },
  // FN-01 (J-2a ①): 거래 포인트 지급·회수 = 중앙과 같은 point 키 (조회 원장은 거래 전원)
  { path: "/admin/trade/points", requirement: TRADE, action: perm("point") },
  // 거래 포인트 충전 = 커뮤니티와 같은 화면·같은 조회 API(`/api/admin/point-charges` = point 키) — 거래 전원이 아니다
  //   (어드민 감사 6단계: 마켓 충전 신청 범위판 `scope=trade` — 같은 point 키)
  { path: "/admin/trade/point-charges", requirement: perm("point") },
  // G-15: 거래 회원 조회(목록·상세·거래·제재 이력 GET) = 중앙 회원과 같은 users 키
  // 어드민 감사 2단계 PM7·결정 2 (2026-12-03): 마켓 회원 조회 = 거래 Admin(O-2 활성 관리자 전원), 계정 정지·해제 = users
  { path: "/admin/trade/members", requirement: TRADE, action: perm("users") },
  // 광고 SSOT §4 (2026-11-07): 거래 상위노출 쓰기 = ads 키 (공통 광고 화면과 같은 키 · API `trade/promotions/[id]` POST)
  { path: "/admin/trade/promotions", requirement: TRADE, action: perm("ads") },
  // 어드민 감사 6단계 (§5-6 G11): 마켓 광고·이벤트 범위판 — 정보 공유 범위판(`/admin/community/ads|events`)과 같은 규칙.
  //   조회 = 원본 공통 광고·이벤트 화면과 같은 전원 · 쓰기 버튼 = 범위판이 그대로 쓰는 공통 부품 안의 원본 판정(ads) — trade 키로 넓어지지 않음.
  { path: "/admin/trade/ads", requirement: ANY },
  { path: "/admin/trade/events", requirement: ANY },
  { path: "/admin/trade", requirement: TRADE },
  { path: "/admin/trade-ad-policies", requirement: TRADE },
  { path: "/admin/trade-flow", requirement: TRADE },
  { path: "/admin/posts-management", requirement: TRADE },
  { path: "/admin/reviews", requirement: TRADE },

  // ── 커뮤니티 (영역별 키)
  { path: "/admin/community", exact: true, requirement: ANY },
  // RS-04: 커뮤니티 문의 = 중앙 고객지원과 같은 support 키
  // 정보 공유 어드민 4단계 C10 — 이의신청 판정: 목록·문의 상세 = 원본 고객지원과 같은 support 키(`/api/admin/community/appeals` GET) ·
  //   판정(인정·기각) = 정보 공유 제재 키(`/api/admin/community/appeals/:id/decide` = requireCommunityAdmin("moderation") + support 확인)
  { path: "/admin/community/appeals", requirement: perm("support"), action: community("moderation") },
  { path: "/admin/community/support", requirement: perm("support") },
  { path: "/admin/community/point-charges", requirement: perm("point") },
  { path: "/admin/community/point-policies", requirement: perm("point") },
  { path: "/admin/community/reports", requirement: community("moderation") },
  { path: "/admin/community/audit", requirement: community("read") },
  { path: "/admin/community/members", requirement: community("read") },
  { path: "/admin/community/restrictions", requirement: community("read"), action: community("moderation") },
  { path: "/admin/community/stats", requirement: community("read") },
  // AD2-08 · §4 (2026-11-07): 커뮤니티 상위노출 — 조회 = 공통 광고 화면과 같은 전원(API GET `community-promotion-orders` 도 같음) ·
  //   쓰기 = ads 키 (API PATCH `community-promotion-orders/[id]` = requireAdsWriteAdmin)
  { path: "/admin/community/promotions", requirement: ANY, action: perm("ads") },
  { path: "/admin/community/points", requirement: community("read"), action: perm("point") },
  // 정보 공유 범위판 (설계 v2 §5-1·§5-2 · Owner 2026-12-02 「계획안 시안대로」) — 원본 공통 화면과 같은 요구 권한
  //   광고 = `/admin/advertising/*` (조회 전원 · 쓰기 ads) · 자리·순서 = 원본과 같은 키 · 이벤트 = `/admin/platform-events` · 알림 = `/admin/notifications`
  //   조회 = 원본과 같은 전원. 쓰기 막기는 범위판이 그대로 쓰는 공통 부품 안의 원본 판정(광고 `useAdsConsoleWriteGuard`·
  //   원본 주소 `useAdminRouteAction("/admin/platform-events" | "/admin/notifications" …)`)이 한다 — 판정을 두 벌 두지 않는다.
  { path: "/admin/community/ads", requirement: ANY },
  { path: "/admin/community/events", requirement: ANY },
  { path: "/admin/community/notifications", requirement: ANY },
  // 어드민 감사 6단계: 배달 광고 범위판 — 위와 같은 규칙 (조회 전원 · 쓰기 = 원본 판정 ads/business)
  { path: "/admin/delivery/ads", requirement: ANY },
  // 모임 어드민 (설계 moim §8 · M5 2026-11-12) — 조회·수정·제재 API 전부 requireAdminPermission("moim").
  //   모임 삭제·복구·콘텐츠 삭제는 같은 화면 안 버튼이지만 API 가 requireSuperAdmin (화면은 최고관리자에게만 버튼 표시)
  { path: "/admin/community/moims", requirement: perm("moim") },
  { path: "/admin/community", requirement: community("content") },
  { path: "/admin/philife", requirement: ANY },

  // ── 채팅
  { path: "/admin/chats", exact: true, query: { type: "trade" }, requirement: chat("trade") },
  { path: "/admin/chats", exact: true, query: { type: "store_order" }, requirement: chat("store_order") },
  { path: "/admin/chats/reported", query: { domain: "trade" }, requirement: chat("trade") },
  { path: "/admin/chats/trade", requirement: chat("trade") },
  { path: "/admin/chats/trade-legacy", requirement: chat("trade") },
  // 거래 흐름 완료 패널로 이동만 하는 화면
  { path: "/admin/chats/trade-complete", requirement: TRADE },
  // 어드민 감사 4단계 G9 (2026-12-03): 옛 주문 채팅 주소 2개는 `/admin/chats?type=store_order`(위 규칙, 같은 chats|business)로 넘기는 이동 화면 — 규칙 그대로
  { path: "/admin/chats/business", requirement: chat("store_order") },
  // 어드민 감사 4단계 재감사 (2026-12-03): 방 상세(`/admin/chats/messenger/{id}`) 화면 틀 = chats 또는 business —
  // 배달·매장 › 주문 채팅에서 주문 없는 배달 주문 방을 열 수 있게. 방별 판정은 서버가 방 행을 읽어 정한다
  // (`requireChatRoomAdmin` → `chatRoomAdminPermissionKeys`: 배달 주문 방만 business, 다른 방은 chats 403 — 화면은 권한 없음 표시).
  { path: "/admin/chats/messenger", requirement: chat("store_order") },
  { path: "/admin/chats", requirement: chat("chats") },
  { path: "/admin/order-chats", requirement: chat("store_order") },

  // ── DIPICK 처리 화면 (최종 감사 P-2 · 2026-12-02): 보기 = 활성 관리자, 처리 버튼 = 서버 쓰기 API 와 같은 business 키
  //    (경고 PATCH·동기화 POST · 라이더 PATCH · 자동 조치 POST/PATCH · 상황판 → 주문·배달 PATCH·복구 POST ·
  //     배달 거리 → delivery/settings PUT·stores/[id] PATCH · 메뉴 관리 → stores/delivery-menus · 상품·리뷰 PATCH ·
  //     홈 선반·목록 노출 정책 PUT — 모두 requireAdminPermission("business"))
  { path: "/admin/delivery-alerts", requirement: ANY, action: perm("business") },
  { path: "/admin/delivery-riders", requirement: ANY, action: perm("business") },
  { path: "/admin/delivery-auto-actions", requirement: ANY, action: perm("business") },
  { path: "/admin/ops-console", requirement: ANY, action: perm("business") },
  { path: "/admin/delivery-distance", requirement: ANY, action: perm("business") },
  /** 메뉴 관리 — 조회 = GET /api/admin/stores/delivery-menus (isRouteAdmin), 쓰기 = business */
  { path: "/admin/delivery-menus", requirement: ANY, action: perm("business") },
  { path: "/admin/store-products", requirement: ANY, action: perm("business") },
  { path: "/admin/store-reviews", requirement: ANY, action: perm("business") },
  { path: "/admin/stores-home-shelves", requirement: ANY, action: perm("business") },
  { path: "/admin/stores-category-policy", requirement: ANY, action: perm("business") },

  // ── 그 밖의 활성 관리자 전원 화면
  ...ANY_ADMIN_PREFIXES.map((path): AdminRouteAccessRule => ({ path, requirement: ANY })),
];

/**
 * 광고 워크스페이스 조치(`POST /api/admin/advertising-workspace/action`) 계열 → 서버 가드와 같은 요구 권한 (G-01 · IA-04).
 * 배달 광고 = business (배달 광고 조치 API 와 같음, ads 를 겹쳐 요구하지 않음) · 사장님 팝업 신청 = business
 * (`platform-popup-requests/[id]/actions` 와 같음) · 피드 배너·플랫폼 팝업 캠페인 = ads ·
 * 거래·커뮤니티 상위노출 = ads (광고 SSOT §4 · 2026-11-07 — 예전 거래 Admin·커뮤니티 promotion 에서 통일).
 */
export function advertisingWorkspaceFamilyActionRequirement(family: string): AdminRouteRequirement {
  switch (family) {
    case "delivery_banner":
    case "delivery_sponsored":
    case "platform_popup_request":
      return perm("business");
    case "feed_banner":
    case "platform_popup_campaign":
      return perm("ads");
    // 광고 SSOT §4 (2026-11-07): 상위노출 쓰기 = ads 키 (도메인 화면·공통 화면 같은 키)
    case "boost_trade":
    case "boost_community":
      return perm("ads");
    default:
      return ANY;
  }
}

export type AdminRouteAccessResolution = {
  matched: boolean;
  rule: AdminRouteAccessRule | null;
  requirement: AdminRouteRequirement;
  /** 쓰기 작업 가드 (없으면 requirement 와 같음) */
  actionRequirement: AdminRouteRequirement;
};

function splitHref(href: string): { pathname: string; query: URLSearchParams } {
  const noHash = String(href ?? "").split("#")[0];
  const qIdx = noHash.indexOf("?");
  const rawPath = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
  const query = new URLSearchParams(qIdx >= 0 ? noHash.slice(qIdx + 1) : "");
  let pathname = rawPath.trim() || "/";
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "");
  return { pathname, query };
}

function ruleMatches(rule: AdminRouteAccessRule, pathname: string, query: URLSearchParams): boolean {
  const pathOk = rule.exact
    ? pathname === rule.path
    : pathname === rule.path || pathname.startsWith(`${rule.path}/`);
  if (!pathOk) return false;
  if (rule.query) {
    for (const [k, v] of Object.entries(rule.query)) {
      if (query.get(k) !== v) return false;
    }
  }
  return true;
}

/** 경로(쿼리 포함 가능) → 접근 요구 권한. 표에 없으면 `matched: false` + any_admin. */
export function resolveAdminRouteAccess(href: string): AdminRouteAccessResolution {
  const { pathname, query } = splitHref(href);
  for (const rule of ADMIN_ROUTE_ACCESS_RULES) {
    if (ruleMatches(rule, pathname, query)) {
      return {
        matched: true,
        rule,
        requirement: rule.requirement,
        actionRequirement: rule.action ?? rule.requirement,
      };
    }
  }
  return { matched: false, rule: null, requirement: ANY, actionRequirement: ANY };
}

/** 권한 키 판정 — 단일 정의 `adminPermissionKeyAllowed` (서버 `permissionKeyAllowed` 와 같음). */
function hasPermission(permissions: readonly string[], key: AdminPermissionKey): boolean {
  return adminPermissionKeyAllowed(permissions, key);
}

export function actorMeetsAdminRouteRequirement(
  requirement: AdminRouteRequirement,
  actor: AdminRouteAccessActor
): boolean {
  if (!isPrivilegedAdminRole(actor.role)) return false;
  const isSuper = normalizeAdminRole(actor.role) === "super_admin";
  const perms = actor.permissions ?? [];
  switch (requirement.kind) {
    case "any_admin":
      return true;
    case "super_admin":
      return isSuper;
    case "permission":
      // 정지된 운영자: 서버 `requireAdminApiActor`(AD-07)가 모든 관리자 API 를 막는다 — 권한 키가 있어도 불가 (최고관리자 제외)
      if (!isSuper && actor.accountSuspended === true) return false;
      return isSuper || hasPermission(perms, requirement.key);
    case "any_permission":
      if (!isSuper && actor.accountSuspended === true) return false;
      return isSuper || requirement.keys.some((k) => hasPermission(perms, k));
    case "domain":
      if (isSuper) return true;
      // 정지된 운영자: 거래 Admin·거래 채팅 불가 — 서버 `requireTradeAdmin`·`requireTradeChatAdmin` 과 같은 규칙
      if (requirement.guard === "trade") return actor.accountSuspended !== true;
      if (requirement.guard === "community") {
        // 정지된 운영자는 홍보 조치 불가 — 서버 `requireCommunityAdmin("promotion")` 과 같은 규칙 (최고관리자 제외)
        if (requirement.area === "promotion" && actor.accountSuspended === true) return false;
        return communityAreaAllowed(perms as readonly AdminPermissionKey[], requirement.area, false);
      }
      if (requirement.scope === "trade") return actor.accountSuspended !== true;
      if (requirement.scope === "store_order") return hasPermission(perms, "chats") || hasPermission(perms, "business");
      return hasPermission(perms, "chats");
  }
}

/**
 * 정보 공유 운영 키(`community`, 5단계 D7) — 범위가 정보 공유일 때 요구 권한 대신 인정.
 * 범위 = 경로가 `/admin/community/**` 이거나(화면 열람·쓰기) 그 화면 안 공통 부품이 넘긴 `scope`.
 * 최고관리자 전용 요구는 그대로 두고, 정지된 운영자는 서버(`requireAdminApiActor` AD-07)와 같이 막는다.
 */
export function communityScopeGrantsRequirement(
  requirement: AdminRouteRequirement,
  actor: AdminRouteAccessActor,
  // 어드민 감사 6단계: 마켓·배달 범위 값도 받지만 community 범위에서만 인정
  scope: AdminPermissionScope | string | null | undefined
): boolean {
  if (scope !== "community") return false;
  if (!isPrivilegedAdminRole(actor.role)) return false;
  if (requirement.kind === "super_admin") return false;
  // 재감사 v2 결정 1 「돈 = 재무 키 하나」: 서버 `requireAdminMoneyAction` 은 범위 문맥 밖에서 finance 만 본다 →
  // 정보 공유 화면 안에서도 재무 요구는 community 키로 열지 않는다 (병합 전 재감사 3 · 화면·서버 판정 일치)
  if (requirement.kind === "permission" && requirement.key === "finance") return false;
  if (actor.accountSuspended === true) return false;
  return hasCommunityScopePermission(actor.permissions);
}

/** 경로의 범위 — 정보 공유 경로면 "community" */
export function adminRouteScopeOf(href: string): AdminPermissionScope | null {
  return isCommunityScopeAdminPath(splitHref(href).pathname) ? "community" : null;
}

/** 화면 열람 가능 여부. */
export function canAccessAdminRoute(href: string, actor: AdminRouteAccessActor): boolean {
  const { requirement } = resolveAdminRouteAccess(href);
  return (
    actorMeetsAdminRouteRequirement(requirement, actor) ||
    communityScopeGrantsRequirement(requirement, actor, adminRouteScopeOf(href))
  );
}

/** 화면 안 쓰기 작업 가능 여부 (`action` 이 없으면 열람과 같음). `scope` = 정보 공유 화면 안 공통 부품이 원본 주소로 물을 때. */
export function canActOnAdminRoute(
  href: string,
  actor: AdminRouteAccessActor,
  scope?: AdminPermissionScope | string | null
): boolean {
  const { actionRequirement } = resolveAdminRouteAccess(href);
  return (
    actorMeetsAdminRouteRequirement(actionRequirement, actor) ||
    communityScopeGrantsRequirement(actionRequirement, actor, scope ?? adminRouteScopeOf(href))
  );
}
