// @vitest-environment jsdom
/**
 * 병합 전 재감사 (2026-12-04 결함 1 후속) — 막힘 버튼의 두 번째 판정(requireAlso) 실제 동작.
 * 서버가 가드 두 개를 차례로 거치는 쓰기(포인트 충전 승인 = point 범위 + 돈 처리)는 둘 다 허용일 때만 버튼이 켜지고 눌린다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const allowedByPath = new Map<string, boolean>();
const guardCalls: string[] = [];

vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminWriteGuard: (path: string) => {
    const allowed = allowedByPath.get(path) ?? false;
    return {
      allowed,
      loading: false,
      reason: allowed ? null : `막힘:${path}`,
      buttonProps: allowed ? { disabled: false } : { disabled: true, title: `막힘:${path}`, "data-admin-permission-denied": "1" },
      guard: () => {
        guardCalls.push(path);
        return allowed;
      },
    };
  },
}));

import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  allowedByPath.clear();
  guardCalls.length = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function renderButton(onClick: () => void) {
  act(() => {
    root.render(
      <AdminGuardedButton guardPath="/admin/point-charges" requireAlso="/admin/money" onClick={onClick}>
        승인
      </AdminGuardedButton>
    );
  });
  return host.querySelector("button")!;
}

describe("AdminGuardedButton requireAlso", () => {
  it("둘 다 허용 → 켜짐·눌림", () => {
    allowedByPath.set("/admin/point-charges", true).set("/admin/money", true);
    const onClick = vi.fn();
    const b = renderButton(onClick);
    expect(b.disabled).toBe(false);
    act(() => b.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it("두 번째(돈 처리)만 막힘 → 꺼짐·이유는 돈 처리 쪽", () => {
    allowedByPath.set("/admin/point-charges", true).set("/admin/money", false);
    const b = renderButton(vi.fn());
    expect(b.disabled).toBe(true);
    expect(b.title).toBe("막힘:/admin/money");
  });
  it("첫 번째만 막힘 → 꺼짐·이유는 첫 번째", () => {
    allowedByPath.set("/admin/point-charges", false).set("/admin/money", true);
    const b = renderButton(vi.fn());
    expect(b.disabled).toBe(true);
    expect(b.title).toBe("막힘:/admin/point-charges");
  });
});
