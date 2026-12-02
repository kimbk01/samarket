import { describe, expect, it, vi } from "vitest";
import { runTradeSettingsSaveSequence } from "@/components/admin/trade/trade-settings-save-sequence";

describe("재감사 v2 G-2 — 거래 설정 저장 하나 = 세 저장처 차례 저장", () => {
  it("바뀐 곳만 순서대로 저장", async () => {
    const order: string[] = [];
    const out = await runTradeSettingsSaveSequence([
      { part: "detail", dirty: true, run: async () => (order.push("detail"), { ok: true }) },
      { part: "confirm", dirty: false, run: async () => (order.push("confirm"), { ok: true }) },
      { part: "app", dirty: true, run: async () => (order.push("app"), { ok: true }) },
    ]);
    expect(order).toEqual(["detail", "app"]);
    expect(out).toEqual({ saved: ["detail", "app"], failed: null });
  });

  it("거래 상세 409(다른 관리자 저장) → 멈추고 뒤 저장처는 부르지 않음", async () => {
    const confirmRun = vi.fn(async () => ({ ok: true as const }));
    const out = await runTradeSettingsSaveSequence([
      { part: "detail", dirty: true, run: async () => ({ ok: false, conflict: true }) },
      { part: "confirm", dirty: true, run: confirmRun },
    ]);
    expect(confirmRun).not.toHaveBeenCalled();
    expect(out).toEqual({ saved: [], failed: { part: "detail", conflict: true, code: null } });
  });

  it("가운데 실패 → 앞은 저장됨·실패한 곳 표시·뒤는 저장 안 함", async () => {
    const appRun = vi.fn(async () => ({ ok: true as const }));
    const out = await runTradeSettingsSaveSequence([
      { part: "detail", dirty: true, run: async () => ({ ok: true }) },
      { part: "confirm", dirty: true, run: async () => ({ ok: false, code: "forbidden" }) },
      { part: "app", dirty: true, run: appRun },
    ]);
    expect(appRun).not.toHaveBeenCalled();
    expect(out).toEqual({ saved: ["detail"], failed: { part: "confirm", conflict: false, code: "forbidden" } });
  });

  it("네트워크 예외도 실패로", async () => {
    const out = await runTradeSettingsSaveSequence([
      {
        part: "app",
        dirty: true,
        run: async () => {
          throw new Error("x");
        },
      },
    ]);
    expect(out.failed).toEqual({ part: "app", conflict: false, code: "network_error" });
  });
});
