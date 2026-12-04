import type { HomeLayoutConfig } from "@/lib/home/home-layout-contract";

/**
 * 허브 첫 화면 자리용 공개 설정 묶음 — 응답 형식 단일 정의 (남은 위험 설계 판 2 §7-1-2).
 * 모두 어드민 공개 설정이다(개인 정보·금액 없음). 항목마다 받지 못했으면 null(= 모름 → 자리는 기기 기억·기본 모양).
 */
export type HubPublicConfig = {
  /** 서버가 묶음을 만든 시각(ms) */
  at: number;
  home: { source: "db" | "default"; revision: string | null; config: HomeLayoutConfig } | null;
  /** 배달 오픈 상태(모집/정식) — 보는 사람별 확인 허용(viewerBypass)은 넣지 않는다(공용 값) */
  deliveryLaunchMode: "recruiting" | "open" | null;
  /** 라운지 이벤트 배너(사진 있는 것) 유무 */
  eventHero: { COMMUNITY_HOME: boolean; TRADE_HOME: boolean } | null;
  /** 로그인 방법 — 켜진 SNS 공급자 이름 순서 + 아이디 로그인 노출 */
  login: { providers: string[]; passwordEnabled: boolean } | null;
  /** 정보 공유 「관심이웃 글만 보기」 띠 */
  philifeNeighborStrip: boolean | null;
};

export function parseHubPublicConfig(v: unknown): HubPublicConfig | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.at !== "number") return null;
  const home = o.home && typeof o.home === "object" ? (o.home as HubPublicConfig["home"]) : null;
  const mode = o.deliveryLaunchMode === "recruiting" || o.deliveryLaunchMode === "open" ? o.deliveryLaunchMode : null;
  const eh = o.eventHero as Record<string, unknown> | null | undefined;
  const eventHero =
    eh && typeof eh === "object" ? { COMMUNITY_HOME: eh.COMMUNITY_HOME === true, TRADE_HOME: eh.TRADE_HOME === true } : null;
  const lg = o.login as Record<string, unknown> | null | undefined;
  const login =
    lg && typeof lg === "object" && Array.isArray(lg.providers)
      ? {
          providers: (lg.providers as unknown[]).filter((p): p is string => typeof p === "string").slice(0, 12),
          passwordEnabled: lg.passwordEnabled !== false,
        }
      : null;
  const strip = typeof o.philifeNeighborStrip === "boolean" ? o.philifeNeighborStrip : null;
  return { at: o.at, home, deliveryLaunchMode: mode, eventHero, login, philifeNeighborStrip: strip };
}
