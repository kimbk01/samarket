// @vitest-environment jsdom
/**
 * 헤더 아이콘 링크(받은 알림·처리 대기 종)는 미리읽기를 하지 않는다.
 * 2026-11-29 운영 실측: 관리자 화면을 열 때마다 /admin/inbox·/admin/customer-platform 미리읽기 요청 4건.
 * next/link 를 받은 prefetch 값을 기록하는 가짜로 바꿔, 실제로 넘기는 값을 본다.
 */
import "@/lib/i18n/admin-catalog";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type React from "react";

const seen: Array<{ href: unknown; prefetch: unknown }> = [];
vi.mock("next/link", () => ({
  default: ({ href, prefetch, children }: { href: unknown; prefetch?: unknown; children?: React.ReactNode }) => {
    seen.push({ href, prefetch });
    return <a>{children}</a>;
  },
}));

import { AdminInboxLink } from "@/components/admin/inbox/AdminInboxLink";
import { AdminNotificationBell } from "@/components/admin/order-notifications/AdminNotificationBell";

describe("헤더 아이콘 링크 — 미리읽기 없음", () => {
  it("받은 알림 아이콘 = prefetch false", () => {
    seen.length = 0;
    renderToStaticMarkup(<AdminInboxLink />);
    expect(seen).toEqual([{ href: "/admin/inbox", prefetch: false }]);
  });

  it("처리 대기 종 = prefetch false", () => {
    seen.length = 0;
    renderToStaticMarkup(<AdminNotificationBell />);
    expect(seen).toEqual([{ href: "/admin/customer-platform#action-queue", prefetch: false }]);
  });

  it("구조 확인 — 새 건 알림 토스트 링크(모든 관리자 화면) = 공용 토스트 링크 칸, prefetch false", () => {
    const provider = fs.readFileSync(
      path.resolve(__dirname, "../../store-points/AdminStorePointPendingProvider.tsx"),
      "utf8"
    );
    expect(provider).toMatch(/toast\.info\(item\.label, \{\s*action:/);
    const host = fs.readFileSync(path.resolve(__dirname, "../../ui/AdminToastHost.tsx"), "utf8");
    expect(host).toMatch(/href=\{item\.action\.href\}\s*\n(?:\s*\/\*\*.*\*\/\n)?\s*prefetch=\{false\}/);
  });
});
