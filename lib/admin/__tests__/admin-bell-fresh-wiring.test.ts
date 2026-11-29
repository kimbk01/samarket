/**
 * 구조 확인(코드 문자열) — 종 「새로 읽기」 연결 (설계 docs/audit/admin-dashboard-refresh-entry-design-2026-11-29.md 결정 3·4).
 * 동작 시험은 `admin-bell-count-cache.test.ts` (캐시 판정) 가 맡는다. 여기서는 호출처가 새로 읽기를 쓰는지만 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

describe("구조 확인 — 종 새로 읽기 연결", () => {
  const provider = read("components/admin/store-points/AdminStorePointPendingProvider.tsx");
  const route = read("app/api/admin/admin-bell/route.ts");
  const cache = read("lib/admin/admin-bell-count-cache.ts");

  it("새로 읽기는 조정기만 내보낸다 — 실시간·알림 변경 = trigger, 처리 직후·화면 refresh = action", () => {
    expect(provider).toContain("run: () => refreshRef.current({ fresh: true }),");
    expect(provider).toContain("const onUpdated = () => realtimeThrottleRef.current?.trigger();");
    expect(provider).toContain("realtimeThrottleRef.current?.trigger();\n      }, 300);");
    expect(provider).toContain("() => realtimeThrottleRef.current?.action() ?? Promise.resolve(),");
    expect(provider).toContain("refresh: refreshAfterAction,");
    expect(provider).toContain("const onQueueChanged = () => {\n      void refreshAfterAction();\n    };");
    expect(provider).toContain("throttle?.resume();");
    expect(provider).toContain("return () => throttle?.dispose();");
    // 조정기 밖에서 새로 읽기를 직접 부르지 않는다
    expect(provider.match(/refresh\(\{ fresh: true \}\)/g) ?? []).toHaveLength(0);
  });

  it("늦게 도착한 옛 응답은 버린다 (요청 순번 연결 · 동작은 admin-bell-latest-response.test.ts)", () => {
    expect(provider).toContain("const seq = bellLatestGateRef.current!.begin();");
    expect(provider).toContain("if (!bellLatestGateRef.current!.accept(seq)) return;");
  });

  it("fresh 요청은 클라이언트 5초 응답 캐시를 쓰지 않는다", () => {
    expect(provider).toContain("cacheTtlMs: fresh ? 0 : 5_000,");
  });

  it("라우트는 ?fresh=1 과 실패 칸 공유 금지를 넘긴다", () => {
    expect(route).toContain('fresh: req.nextUrl.searchParams.get("fresh") === "1",');
    expect(route).toContain("shareable: (c) => c.total_complete && c.unavailable.length === 0,");
  });

  it("종 캐시는 공유 캐시를 만료시키지 않는다 (요청 끝 만료가 새 값까지 지움)", () => {
    expect(cache).not.toMatch(/revalidateTag\(/);
  });
});
