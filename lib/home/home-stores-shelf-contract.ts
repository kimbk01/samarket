/**
 * `GET /api/home/stores-shelf` 계약 — 화면·서버 공용 (홈 선반 직렬 사슬 설계 2026-12-04 §5-1).
 *
 * 홈 「배달 매장」 선반이 그릴 것만 한 번에 준다: 고른 매장(보일 수 + 3 이하, 고른 순서) + 매장별 메뉴 후보(최대 12).
 * 매장 고르기(「지난번에 안 나온 매장 먼저」)는 서버가 화면이 보낸 기록으로 하고, 메뉴 돌리기는 화면이 그대로 한다.
 * 서버는 기록을 저장하지 않는다 — 기록 저장(`rot.commit`)은 화면 몫.
 *
 * 요청:
 * - `mode=session|rotate` — 세션 안 그대로 / 새 실행·당겨서 새로고침 교체
 * - `keep=<id8,…>` — 이번 세션에 고른 매장(세션 모드, 최대 5)
 * - `seen=<id8,…>` — 보인 기록(최근 것이 앞, 최대 80 = `HOME_SHOWN_LOG_CAP`)
 *   매장 uuid 앞 8글자만 보낸다(80개 ≈ 720자 · GET 유지). 겹치면 같은 순위로 취급 — 화면 영향은 교체 순서 하나.
 */
import type { DeliveryViewerGate } from "@/lib/stores/delivery-viewer-gate";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";
import { HOME_STORE_SHOW_MAX, type HomeStoresConfig } from "@/lib/home/home-layout-contract";
import type { HomeStoreMenuItem } from "@/lib/home/home-catalog-types";
import { HOME_SHOWN_LOG_CAP, keepSessionPick, rotateUnseenFirst } from "@/lib/home/home-rotation";
import { filterHomeStorePool, type HomeStorePoolItem } from "@/lib/home/home-store-pool";

export const HOME_STORES_SHELF_PATH = "/api/home/stores-shelf";
/** 메뉴 없는 매장을 빼고도 채우도록 보일 수보다 3곳 더 */
export const HOME_STORES_SHELF_EXTRA = 3;

export type HomeStoresShelfMode = "session" | "rotate";

export type HomeStoresShelfRequest = {
  mode: HomeStoresShelfMode;
  /** id8 */
  keep: string[];
  /** id8 — 최근 것이 앞 */
  seen: string[];
};

/** 선반 매장 1곳 — 홈이 실제로 그리는 칸만 */
export type HomeStoresShelfStore = Pick<
  StoreHomeFeedItem,
  "id" | "slug" | "nameKo" | "primaryNameKo" | "regionLabel" | "status" | "profileImageUrl" | "isSampleStore"
> & {
  adLabel: boolean;
  /** 메뉴 후보(최대 12) — 화면이 이 안에서 돌린다 */
  menus: HomeStoreMenuItem[];
};

export type HomeStoresShelfResponse = {
  ok: true;
  viewer_gate: DeliveryViewerGate;
  stores: HomeStoresShelfStore[];
  meta?: { ranking_authority?: "new" | "old" };
};

const ID8_RE = /^[0-9a-f]{8}$/;

export function homeShelfId8(id: string): string {
  return id.trim().slice(0, 8).toLowerCase();
}

function id8List(raw: string | null, cap: number): string[] {
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const v = part.trim().toLowerCase();
    if (!ID8_RE.test(v) || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= cap) break;
  }
  return out;
}

export function buildHomeStoresShelfUrl(req: {
  mode: HomeStoresShelfMode;
  keep: readonly string[];
  seen: readonly string[];
}): string {
  const keep = req.keep.slice(0, HOME_STORE_SHOW_MAX).map(homeShelfId8);
  const seen = req.seen.slice(0, HOME_SHOWN_LOG_CAP).map(homeShelfId8);
  const qs = new URLSearchParams({ mode: req.mode });
  if (keep.length > 0) qs.set("keep", keep.join(","));
  if (seen.length > 0) qs.set("seen", seen.join(","));
  return `${HOME_STORES_SHELF_PATH}?${qs.toString()}`;
}

export function parseHomeStoresShelfQuery(searchParams: URLSearchParams): HomeStoresShelfRequest {
  return {
    mode: searchParams.get("mode") === "session" ? "session" : "rotate",
    keep: id8List(searchParams.get("keep"), HOME_STORE_SHOW_MAX),
    seen: id8List(searchParams.get("seen"), HOME_SHOWN_LOG_CAP),
  };
}

/**
 * 선반 매장 고르기 — 예전 화면(`HomeStoresSection`)이 하던 것과 같은 순서:
 * 어드민 설정으로 거르기(`filterHomeStorePool`, 영업시간 밖도 후보) → 세션이면 고른 매장 유지 / 아니면 안 나온 매장 먼저
 * → 보일 수 + 3.
 */
export function pickHomeStoresShelfOrder<T extends HomeStorePoolItem>(
  candidates: readonly T[],
  cfg: HomeStoresConfig,
  req: HomeStoresShelfRequest
): T[] {
  // Owner 2026-11-09 「샘플이라도 배달 지역 안이면 홈에서도 보여야」 — 영업시간 밖 매장도 후보(상태 표시)
  const pool = filterHomeStorePool(candidates, cfg, { requireOpen: false });
  const take = Math.min(cfg.showCount, HOME_STORE_SHOW_MAX) + HOME_STORES_SHELF_EXTRA;
  const idOf = (s: T) => homeShelfId8(s.id);
  return req.mode === "session"
    ? keepSessionPick(pool, idOf, req.keep, take)
    : rotateUnseenFirst(pool, idOf, req.seen, take);
}

export type HomeStoresShelfFetchOutcome =
  | { kind: "ok"; body: HomeStoresShelfResponse }
  | { kind: "login_required" }
  | { kind: "error" };

/** 응답 해석 — 401·`viewer_gate=login_required` 는 같은 「로그인 필요」(회원 확인 중이면 화면이 뼈대를 유지) */
export function classifyHomeStoresShelfResponse(status: number | null, json: unknown): HomeStoresShelfFetchOutcome {
  if (status === 401) return { kind: "login_required" };
  if (status == null || status < 200 || status >= 300) return { kind: "error" };
  const body = json as Partial<HomeStoresShelfResponse> | null;
  if (!body || body.ok !== true || !Array.isArray(body.stores) || typeof body.viewer_gate !== "string") {
    return { kind: "error" };
  }
  if (body.viewer_gate === "login_required") return { kind: "login_required" };
  return { kind: "ok", body: body as HomeStoresShelfResponse };
}

/**
 * 회원 확인 단계별 처리 (설계 §5-3):
 * - 확인 중: 결과가 정상이면 그린다. 로그인 필요·오류면 뼈대를 유지하고 회원 확정 뒤 1회만 다시 부른다.
 * - 회원 확정: 그대로 그린다(로그인 필요 = 비회원 안내, 오류 = 오류 칸 — 실패를 「매장 없음」으로 바꾸지 않음, 감사 E8).
 */
export function decideHomeStoresShelfOutcome(
  outcome: HomeStoresShelfFetchOutcome,
  phase: "checking" | "member"
): "apply" | "wait_for_member" {
  if (phase === "member") return "apply";
  return outcome.kind === "ok" ? "apply" : "wait_for_member";
}
