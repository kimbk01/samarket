import { MyContent } from "./MyContent";

/**
 * `/my` — same shell as `/mypage`.
 * DO NOT: `redirect("/mypage")` RSC — Cap WebView hits React #310 / Application error.
 * 서버 대기 없음 — `/mypage` 와 같은 규칙(남은 위험 설계 판 2 §2-B). 매장·관리자 값은 분류 화면이 읽는다.
 */
export default function MyPage() {
  return <MyContent />;
}
