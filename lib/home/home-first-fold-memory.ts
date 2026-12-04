import { createAccountShapeMemory, intInRange } from "@/lib/home/account-shape-memory";
import type { HomeTopPresence } from "@/lib/home/home-top-areas";

/**
 * HOME 첫 화면 모양 기억 — 계정별 (전체 감사 §4-4 H1·H5·H6). 하단 탭 뼈대(`HomeHubFirstFold`)와 홈 화면 첫 그림이 같은 값을 쓴다.
 * 공개 설정 묶음(`useHubPublicConfig().home`)이 있으면 칸 구성은 그 값으로 정하고(남은 위험 설계 판 2 §2-E-1),
 * 이 기억은 묶음을 모를 때의 보조 + 「내 진행 중」 대기 줄 종류에만 쓴다.
 * 칸 켜짐(정보 띠·배너·서비스·telRING·내 진행 중) · 서비스 칸 수 · 주소 알약 · 회원 머리줄(종) 여부만 남긴다.
 */
export type HomeMyActivityKind = "trade" | "order";

export type HomeFirstFoldShape = HomeTopPresence & {
  /** 「내 진행 중」 줄 종류(순서대로) — 자리 안 대기 줄 모양에만 쓴다. `my` = 칸 자리(켜짐·회원)이며 줄 수와 무관(E-5) */
  myKinds: HomeMyActivityKind[];
  /** 서비스 칸 수 (환율 계산·전체 포함) */
  tiles: number;
  /** 머리줄 주소 알약 */
  address: boolean;
  /** 마지막으로 그린 홈이 회원 화면(종) — 아니면 로그인 버튼 */
  member: boolean;
};

const STORAGE_KEY = "dibay:home-first-fold:v1";

/** 서비스 칸 최대 = 고정 순서 6 + 환율 계산 + 전체 */
export const HOME_SERVICE_TILES_MAX = 8;

function bool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

export function parseHomeFirstFoldShape(v: unknown): HomeFirstFoldShape | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const banner = bool(o.banner);
  const services = bool(o.services);
  const telring = bool(o.telring);
  const info = bool(o.info);
  const my = bool(o.my);
  const address = bool(o.address);
  const member = bool(o.member);
  const tiles = intInRange(o.tiles, 0, HOME_SERVICE_TILES_MAX);
  const myKinds = Array.isArray(o.myKinds)
    ? o.myKinds.filter((k): k is HomeMyActivityKind => k === "trade" || k === "order").slice(0, 2)
    : undefined;
  if (
    banner === undefined ||
    services === undefined ||
    telring === undefined ||
    info === undefined ||
    my === undefined ||
    address === undefined ||
    member === undefined ||
    tiles === undefined ||
    myKinds === undefined
  ) {
    return null;
  }
  return { banner, services, telring, info, my, myKinds, address, member, tiles };
}

/** 기억이 없을 때 = 코드 기본 홈 구성(`DEFAULT_HOME_LAYOUT`: 칸 모두 켬 · 서비스 6 + 2) */
export function defaultHomeFirstFoldShape(member: boolean): HomeFirstFoldShape {
  return {
    banner: true,
    services: true,
    telring: true,
    info: true,
    /** 코드 기본 구성은 「내 진행 중」 칸 켬 — 회원만 자리 */
    my: member,
    myKinds: [],
    address: true,
    member,
    tiles: HOME_SERVICE_TILES_MAX,
  };
}

export const homeFirstFoldMemory = createAccountShapeMemory(STORAGE_KEY, parseHomeFirstFoldShape);
