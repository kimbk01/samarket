/**
 * 같은 화면을 두 주소로 여는 허브 — HOME(`/`·`/home`)·MY(`/mypage`·`/my`).
 * 앱은 `/` 로 시작하는데 HOME 탭 주소는 `/home` 이라, 콜드 실행 뒤 첫 HOME 탭이 보관 화면 대신 다른 화면 조각으로
 * 처음부터 다시 그려졌고(배너 빈칸·회색 칸 재등장), `/` 에서 HOME 을 다시 누르면 「맨 위로」 대신 이동했다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` H8). 이번 실행에서 마지막으로 본 주소로 탭 주소를 맞춘다.
 */
const HOME_ALIASES = ["/", "/home"] as const;
const MYPAGE_ALIASES = ["/mypage", "/my"] as const;

let lastHome: string = "/";
let lastMypage: string = "/mypage";

function norm(p: string | null | undefined): string {
  const s = (p ?? "").split("?")[0] ?? "";
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

/** 지금 경로를 기록한다 — 허브 첫 화면 경로일 때만 */
export function noteHubSurfacePath(pathname: string | null | undefined): void {
  const p = norm(pathname);
  if ((HOME_ALIASES as readonly string[]).includes(p)) lastHome = p;
  else if ((MYPAGE_ALIASES as readonly string[]).includes(p)) lastMypage = p;
}

/** 탭 설정 주소가 별칭 허브면 이번 실행에서 마지막으로 본 주소, 아니면 그대로 */
export function resolveHubSurfaceAliasHref(tabHref: string): string {
  const p = norm(tabHref);
  if (p !== tabHref) return tabHref;
  if ((HOME_ALIASES as readonly string[]).includes(p)) return lastHome;
  if ((MYPAGE_ALIASES as readonly string[]).includes(p)) return lastMypage;
  return tabHref;
}

/** 시험 전용 */
export function __resetHubSurfaceAliasForTest(): void {
  lastHome = "/";
  lastMypage = "/mypage";
}
