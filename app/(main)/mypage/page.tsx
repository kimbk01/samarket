import { MyContent } from "../my/MyContent";

/**
 * `/mypage` — Cold Boot / Bottom Tab Cache-First.
 * DO NOT: await anything on this route (hub extras / CMS / trade counts / owner-store·admin seeds).
 * 홈은 매장·관리자 값을 쓰지 않는다 — 그 값은 분류 화면(`mypage/section/[section]`)이 서버에서 직접 읽는다
 * (남은 위험 설계 판 2 §2-B · 2026-12-05: MY 진입당 인증 1 + `stores` 1 + `admin_memberships` 1 대기 제거).
 */
export default function MypagePage() {
  return <MyContent />;
}
