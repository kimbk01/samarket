/**
 * @vitest-environment node
 * 광고 설계 v4 §3-6 — 어드민 자리·순서 화면 「위가 먼저」 저장과 앱 순서의 관계.
 * Owner PO-5 (2026-11-17 · 결함 G-4: 낮은 순서 팝업·당김이 한 번도 안 나옴) 를 지킨다:
 * 앱 순서 = 필수 → 화면 지정 → 덜 본 것 → 어드민 순서(같을 때만) → 시작 → id.
 * 어드민 순서 저장은 유지하되, 고객 순서를 「어드민 순서 먼저」로 바꾸지 않는다 (G-4 재발 방지).
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { comparePopupCandidatesForRotation } from "@/lib/platform-popup/popup-rotation";
import { resolvePopupAd, type PlatformPopupCandidate } from "@/lib/platform-popup/resolve-popup-ad";

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: vi.fn(async () => ({ ok: true, actor: { userId: "admin-1" } })),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: vi.fn(async () => undefined) }));

function candidate(p: Partial<PlatformPopupCandidate> & { id: string }): PlatformPopupCandidate {
  return {
    id: p.id,
    status: "active",
    approvalStatus: "approved",
    priority: p.priority ?? 0,
    startAt: p.startAt ?? "2026-01-01T00:00:00.000Z",
    endAt: "2026-12-31T00:00:00.000Z",
    timezone: "Asia/Manila",
    surfaces: p.surfaces ?? ["GLOBAL"],
    presentationType: "center_modal",
    frequencyMode: "once_per_session",
    creative: {
      id: `cr-${p.id}`,
      status: "ready",
      aspectW: 36,
      aspectH: 25,
      creativeMode: "card",
      assetPath: `campaigns/${p.id}/a.webp`,
      assetUrl: `https://cdn.example/${p.id}.webp`,
      altText: "Ad",
    },
    ctaType: "internal_page",
    ctaTarget: "/market",
    externalUrl: null,
    ctaLabel: "Go",
    title: `T ${p.id}`,
    body: `B ${p.id}`,
    suppressionMode: "SESSION",
    suppressionDurationSeconds: null,
    ctaLookup: { exists: true, visible: true, authorized: true },
    suppressions: [],
    lastImpressionAt: p.lastImpressionAt ?? null,
    ...(p.queueClass ? { queueClass: p.queueClass } : {}),
  } as PlatformPopupCandidate;
}

/** 앱이 한 번 들어올 때 차례로 보이는 순서 — 1위를 보이고 빼고 다시 판정 (진입 대기열과 같은 판정 함수) */
function shownOrder(cands: PlatformPopupCandidate[]): string[] {
  const out: string[] = [];
  let rest = cands.slice();
  while (rest.length) {
    const r = resolvePopupAd({ pathname: "/market", now: new Date("2026-08-01T00:00:00.000Z"), sessionKey: "s", candidates: rest });
    const id = r.ok && r.winner ? r.winner.campaignId : null;
    if (!id) break;
    out.push(id);
    rest = rest.filter((c) => c.id !== id);
  }
  return out;
}

/** 순서 저장 처리부 가짜 — 저장은 DB 함수 admin_ads_placement_reorder 한 번(전부 쓰기 또는 하나도 안 씀 · G3) */
function fakeSb(rows: { id: string; priority: number }[]) {
  return {
    from: (table: string) => {
      throw new Error(`unexpected table access ${table} — order save must be one DB function call`);
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn !== "admin_ads_placement_reorder" || args.p_table !== "platform_popup_campaigns") {
        return { data: null, error: { message: `unexpected rpc ${fn}` } };
      }
      const items = args.p_items as { id: string; expected: number | null; value: number }[];
      for (const it of items) {
        const row = rows.find((r) => r.id === it.id);
        if (!row) return { data: { ok: false, error: "not_found" }, error: null };
        if (row.priority !== it.expected) return { data: { ok: false, error: "stale_order" }, error: null };
      }
      const before: Record<string, number> = {};
      const after: Record<string, number> = {};
      for (const it of items) {
        const row = rows.find((r) => r.id === it.id)!;
        if (row.priority === it.value) continue;
        before[row.id] = row.priority;
        after[row.id] = it.value;
        row.priority = it.value;
      }
      return { data: { ok: true, before, after }, error: null };
    },
  } as never;
}

describe("어드민 순서 저장 · 앱 순서 (PO-5 유지 — 어드민 순서는 같을 때만)", () => {
  it("순서 저장은 위가 먼저 = 큰 priority 로 쓰고, 팝업 3개는 진입마다 모두 차례로 나온다 (G-4 재발 없음)", async () => {
    const { savePlacementOrder } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    const rows = [
      { id: "p1", priority: 0 },
      { id: "p2", priority: 0 },
      { id: "p3", priority: 0 },
    ];
    const res = await savePlacementOrder(new NextRequest("http://x/api/admin/ads-console/placements/order", { method: "POST" }), fakeSb(rows), {
      spot: "app_popup",
      target: "TRADE",
      revision: null,
      items: [
        { id: "p1", expected: 0 },
        { id: "p2", expected: 0 },
        { id: "p3", expected: 0 },
      ],
    });
    expect(res.status).toBe(200);
    expect(rows.map((r) => r.priority)).toEqual([30, 20, 10]);

    // 진입 1회 최대 2개 — 본 팝업은 본 시각이 갱신된다. 3번째 팝업도 다음 진입에 나와야 한다.
    const seen: Record<string, string | null> = { p1: null, p2: null, p3: null };
    const everShown = new Set<string>();
    let clock = Date.parse("2026-08-01T00:00:00.000Z");
    for (let entry = 0; entry < 3; entry += 1) {
      const order = shownOrder(rows.map((r) => candidate({ id: r.id, priority: r.priority, lastImpressionAt: seen[r.id] }))).slice(0, 2);
      for (const id of order) {
        clock += 1000;
        seen[id] = new Date(clock).toISOString();
        everShown.add(id);
      }
    }
    expect([...everShown].sort()).toEqual(["p1", "p2", "p3"]);
  });

  it("아무도 안 본 상태에서는 어드민 순서(위가 먼저)대로", () => {
    const list = [candidate({ id: "p3", priority: 10 }), candidate({ id: "p1", priority: 30 }), candidate({ id: "p2", priority: 20 })];
    expect(shownOrder(list)).toEqual(["p1", "p2", "p3"]);
  });

  it("덜 본 것이 어드민 순서보다 먼저 (PO-5)", () => {
    const top = candidate({ id: "top", priority: 30, lastImpressionAt: "2026-07-31T00:00:00.000Z" });
    const low = candidate({ id: "low", priority: 10, lastImpressionAt: null });
    expect([top, low].sort(comparePopupCandidatesForRotation).map((c) => c.id)).toEqual(["low", "top"]);
  });

  it("필수 → 화면 지정 → 그 다음", () => {
    const list = [
      candidate({ id: "global-top", priority: 30 }),
      candidate({ id: "trade-only", priority: 10, surfaces: ["TRADE"] }),
      candidate({ id: "must", priority: 0, queueClass: "mandatory", lastImpressionAt: "2026-07-31T00:00:00.000Z" }),
    ];
    expect(list.sort(comparePopupCandidatesForRotation).map((c) => c.id)).toEqual(["must", "trade-only", "global-top"]);
  });

  it("당겨서 새로고침도 같은 비교 함수 — 1등만 매번 나오지 않고 덜 본 것으로 교체", () => {
    const ptr = [
      candidate({ id: "x", priority: 10, lastImpressionAt: null }),
      candidate({ id: "y", priority: 30, lastImpressionAt: "2026-07-30T00:00:00.000Z" }),
      candidate({ id: "z", priority: 20, lastImpressionAt: "2026-07-29T00:00:00.000Z" }),
    ];
    expect(ptr.sort(comparePopupCandidatesForRotation).map((c) => c.id)).toEqual(["x", "z", "y"]);
  });
});
