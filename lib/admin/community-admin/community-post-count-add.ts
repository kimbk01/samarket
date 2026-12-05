/**
 * 어드민 조회수·공감 「더하기」 계약 (docs/audit/info-share-read-audit-2026-12-05.md §8).
 * 숫자를 직접 정하지 않는다 — 고른 글마다 랜덤(최소~최대) 또는 같은 수를 **기존 수에 더한다**.
 * 빼기는 어드민이 더한 수 안에서만(실제 조회·공감 아래로 안 내려감 · DB 함수 `admin_add_community_post_counts` 가 강제).
 * 순수 함수 — 화면 미리보기가 쓰고, 적용은 미리보기 숫자 그대로 보낸다.
 */

export const COMMUNITY_POST_COUNT_ADD_MAX_ITEMS = 200;
/** 한 번에 더하거나 뺄 수 있는 수 (DB 함수와 같은 값) */
export const COMMUNITY_POST_COUNT_ADD_MAX_DELTA = 100000;

export type CountAddTarget = "view" | "like" | "both";
export type CountAddMode = "random" | "fixed" | "subtract";

export type CountAddPostInput = {
  id: string;
  viewActual: number;
  viewAdded: number;
  likeActual: number;
  likeAdded: number;
};

export type CountAddPreviewRow = {
  id: string;
  viewDelta: number;
  likeDelta: number;
  viewBefore: number;
  viewAfter: number;
  likeBefore: number;
  likeAfter: number;
};

function clampInt(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(COMMUNITY_POST_COUNT_ADD_MAX_DELTA, Math.floor(n)));
}

/** min~max 사이 정수 하나 (둘 다 포함) */
export function randomIntInclusive(min: number, max: number, rand: () => number = Math.random): number {
  const lo = Math.min(clampInt(min), clampInt(max));
  const hi = Math.max(clampInt(min), clampInt(max));
  return lo + Math.floor(rand() * (hi - lo + 1));
}

/**
 * 미리보기 — 글마다 더할 수(빼기는 음수)를 정한다.
 * - random: 글마다 min~max 랜덤
 * - fixed: 글마다 같은 수(min)
 * - subtract: 글마다 min~max 랜덤으로 빼되 **그 글에 더한 수까지만**
 */
export function buildCountAddPreview(
  posts: readonly CountAddPostInput[],
  opts: { target: CountAddTarget; mode: CountAddMode; min: number; max: number },
  rand: () => number = Math.random
): CountAddPreviewRow[] {
  const pick = () => (opts.mode === "fixed" ? clampInt(opts.min) : randomIntInclusive(opts.min, opts.max, rand));
  return posts.map((p) => {
    let viewDelta = 0;
    let likeDelta = 0;
    if (opts.target === "view" || opts.target === "both") {
      const n = pick();
      viewDelta = opts.mode === "subtract" ? -Math.min(n, Math.max(0, p.viewAdded)) : n;
    }
    if (opts.target === "like" || opts.target === "both") {
      const n = pick();
      likeDelta = opts.mode === "subtract" ? -Math.min(n, Math.max(0, p.likeAdded)) : n;
    }
    const viewBefore = p.viewActual + p.viewAdded;
    const likeBefore = p.likeActual + p.likeAdded;
    return {
      id: p.id,
      viewDelta,
      likeDelta,
      viewBefore,
      viewAfter: viewBefore + viewDelta,
      likeBefore,
      likeAfter: likeBefore + likeDelta,
    };
  });
}
