/**
 * 쓰기 버튼 판정 경로 — 단일 정의 (어드민 재감사 v2 §4-5 · Owner 「전체 승인」 2026-12-04).
 *
 * 「관리자 전원」 화면 안에서 좁은 권한 API 를 부르는 버튼은 `AdminGuardedButton guardPath={…}`(꺼짐 + 이유)로 그린다.
 * 경로는 접근표(`admin-route-access.ts`)에서 그 API 의 서버 가드와 **같은 권한 키**를 `action` 으로 요구하는 곳이다.
 * 짝(경로 → 키 → API 가드)은 `lib/admin/__tests__/admin-write-guard-paths.test.ts` 가 대조한다.
 * Client-safe (서버 모듈 import 없음).
 */
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";

export const ADMIN_WRITE_GUARD_PATH_IDS = [
  "notificationSend",
  "memberNoticeWrite",
  "notificationSoundWrite",
  "platformEventWrite",
  "launchIntroWrite",
  "loungeSlotsWrite",
  "tradeMenuWrite",
  "messengerContactsWrite",
  "pointChargeDecide",
  "businessCashChargeDecide",
  "moneyAction",
] as const;

export type AdminWriteGuardPathId = (typeof ADMIN_WRITE_GUARD_PATH_IDS)[number];

/**
 * id → 접근표 경로. 이 경로는 링크가 아니라 「화면 권한 키」다(정적 링크 검사는 `…GuardPath` 함수의 return 을 키로 본다 —
 * 옛 주소(이동 page)여도 접근표 규칙은 그대로 살아 있어 키로 쓸 수 있다).
 */
export function adminWriteGuardPath(id: AdminWriteGuardPathId): string {
  switch (id) {
    /** 알림 실제 발송·예약·재개·재발송·발송 대기 내용 수정·다른 회원에게 시험 발송 = `manage` (정보 공유 화면은 `community` 키도 — 서버 InScope 와 같음) */
    case "notificationSend":
      return "/admin/notifications";
    /** 회원 공지 글 쓰기·숨김 (`app-notices` POST·PATCH, 회원 대상) = `settings` */
    case "memberNoticeWrite":
      return "/admin/app/notices";
    /** 알림 소리 단일 정의 저장 (`notification-sound-ssot` PATCH) = `manage` */
    case "notificationSoundWrite":
      return "/admin/notifications";
    /** 이벤트 등록·수정·노출 (`platform-events` POST·[id] PATCH·distribution PUT·upload-image) = `ads` */
    case "platformEventWrite":
      return "/admin/platform-events";
    /** 시작 화면 그림 올리기 (`launch-intro/upload`) = `ads` */
    case "launchIntroWrite":
      return "/admin/platform-promotion/intro";
    /** 라운지 배너 자리 상한 저장 (`feed-ads/lounge-slots` PATCH) = `ads` */
    case "loungeSlotsWrite":
      return "/admin/feed-ads";
    /** 하단 탭 정리 (`main-bottom-nav/prune-orphan-market`) — 서버가 `settings` 또는 이 화면의 쓰기 판정으로 허용 */
    case "tradeMenuWrite":
      return "/admin/menus/trade";
    /** 연락처 동기화 운영 설정 저장·지금 복구 (`messenger/contacts-settings` PUT·`contacts-recover`) = 최고관리자 */
    case "messengerContactsWrite":
      return "/admin/messenger/contacts";
    /** 포인트 충전 승인·반려·보류 (`point-charges/[id]`) = `point` */
    case "pointChargeDecide":
      return "/admin/point-charges";
    /** 매장 Cash 충전 승인·반려 (`business-cash-charges` POST = 돈 처리 가드) = `finance` */
    case "businessCashChargeDecide":
      return "/admin/delivery-ads/cash-charges";
    /** 돈 처리 (`requireAdminMoneyAction`) = `finance` */
    case "moneyAction":
      return ADMIN_MONEY_ACTION_ROUTE;
  }
}

export const ADMIN_WRITE_GUARD_PATHS = Object.fromEntries(
  ADMIN_WRITE_GUARD_PATH_IDS.map((id) => [id, adminWriteGuardPath(id)])
) as Readonly<Record<AdminWriteGuardPathId, string>>;
