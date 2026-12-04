import {
  resolveAudienceBanners,
  resolveHomeServiceTiles,
  resolveVisibleHomeSections,
  type HomeLayoutConfig,
} from "@/lib/home/home-layout-contract";
import type { HomeTopPresence } from "@/lib/home/home-top-areas";

/**
 * 홈 첫 화면 칸 구성 — 실제 홈(`HomeScreen`)과 첫 화면 자리(`HomeHubFirstFold`)가 **같은 함수**로 정한다
 * (남은 위험 설계 판 2 §2-E-1 · §7-1-2 · §2-E-5).
 *
 * - 칸 켬/끔 = `resolveVisibleHomeSections` · 배너 = 이 사람 대상 배너(`resolveAudienceBanners`)가 1장 이상일 때
 *   · 서비스 칸 수 = `resolveHomeServiceTiles` + 환율 계산·전체 2칸 · 주소 알약 = `header.showAddress`.
 * - 「내 진행 중」 = 칸이 켜져 있고 회원이면 **항상 자리** — 진행 중이 없으면 「없음」 한 줄(E-5). 진행 건수와 무관하다.
 */
export type HomeFirstFoldPresence = HomeTopPresence & {
  /** 서비스 칸 수 (환율 계산·전체 포함) — 서비스 칸이 없으면 0 */
  tiles: number;
  /** 머리줄 주소 알약 */
  address: boolean;
};

export function resolveHomeFirstFoldPresence(
  layout: HomeLayoutConfig,
  member: boolean,
  now: number = Date.now()
): HomeFirstFoldPresence {
  const sections = resolveVisibleHomeSections(layout, !member);
  const banner = sections.includes("banner") && resolveAudienceBanners(layout, !member, now).length > 0;
  const services = sections.includes("services") && layout.services.some((s) => s.visible);
  return {
    banner,
    services,
    telring: sections.includes("telring"),
    info: sections.includes("infoStrip"),
    my: sections.includes("myActivity") && member,
    tiles: services ? resolveHomeServiceTiles(layout.services).length + 2 : 0,
    address: layout.header.showAddress,
  };
}
