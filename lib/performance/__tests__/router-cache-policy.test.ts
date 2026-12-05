import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";
import { ROUTER_CACHE_STALE_TIMES_S, ROUTER_PREFETCH_REWARM_MIN_HIDDEN_MS } from "@/lib/performance/router-cache-policy";

describe("router cache policy", () => {
  it("next.config.js staleTimes 와 같은 값", async () => {
    const require = createRequire(import.meta.url);
    // next.config.js 는 단계(phase)를 받는 함수 — 개발 단계로 부르면 공개 키를 받지 않는다(Auth Amendment 2026-12-05 (2))
    const load = require(path.resolve(process.cwd(), "next.config.js")) as (
      phase: string
    ) => Promise<{ experimental?: { staleTimes?: { dynamic?: number; static?: number } } }>;
    const cfg = await load("phase-development-server");
    expect(cfg.experimental?.staleTimes).toEqual(ROUTER_CACHE_STALE_TIMES_S);
  });

  it("복귀 재준비 기준 = dynamic 만료", () => {
    expect(ROUTER_PREFETCH_REWARM_MIN_HIDDEN_MS).toBe(300_000);
  });
});
