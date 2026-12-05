import { redirect } from "next/navigation";

/**
 * 예전 위치 선택 화면(sessionStorage 좌표 전달) — 주소 단일 정의 2단계에서 호출처 0 이라 화면을 지웠다.
 * 설치된 앱의 경로 목록(Android `DibayAppRouteGuard` 의 `address`)·예전 링크가 404 가 되지 않게 주소 관리로 보낸다.
 */
export default function AddressSelectRedirectPage() {
  redirect("/mypage/addresses");
}
