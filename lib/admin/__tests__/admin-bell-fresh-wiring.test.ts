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

  it("실시간 신호·알림 변경 = 간격 제한(창마다 5초 최대 1번 + 끝 1번) 을 거친 fresh", () => {
    expect(provider).toContain("run: () => refreshRef.current({ fresh: true, realtime: true }),");
    expect(provider).toContain('opts?.realtime ? ":rt" : ""');
    expect(provider).toContain("throttle?.resume();");
    expect(provider).toContain("const onUpdated = () => realtimeThrottleRef.current?.trigger();");
    expect(provider).toContain("realtimeThrottleRef.current?.trigger();\n      }, 300);");
    expect(provider).toContain("return () => throttle?.dispose();");
  });

  it("이 창의 처리 직후(바로 + 0.8초 뒤)·화면 refresh = fresh 바로 + 간격 제한에 알림", () => {
    expect(provider.match(/void refreshAfterLocalAction\(\);/g)?.length ?? 0).toBe(2);
    expect(provider).toContain("realtimeThrottleRef.current?.noteExternalRead();\n    return refresh({ fresh: true });");
    expect(provider).toContain("}, [refresh, refreshAfterLocalAction]);");
  });

  it("화면에 넘기는 refresh(문의 답변 직후 등) = fresh", () => {
    expect(provider).toContain("const refreshAfterAction = refreshAfterLocalAction;");
    expect(provider).toContain("refresh: refreshAfterAction,");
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
