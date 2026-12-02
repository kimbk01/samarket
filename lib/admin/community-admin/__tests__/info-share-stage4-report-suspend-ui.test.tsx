// @vitest-environment jsdom
import "@/lib/i18n/admin-catalog";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

/**
 * 정보 공유 어드민 4단계 계획 차이 S1 — 신고 인정 시트에서 「계정 정지도 함께」(설계 §5-3 S1).
 * 실패 재현: 예전엔 계정 정지를 고를 수 없어 회원 화면으로 나가야 했다.
 * 지금: 신고 판정 성공 뒤 같은 흐름에서 공통 회원 정지 API(L3 · 회원 이름 재입력) · users 권한 없으면 비활성 · 판정 실패면 정지 안 함.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/community/reports",
}));
const me = { permissions: ["reports", "users"] as string[], isSuperAdmin: false, loading: false };
vi.mock("@/hooks/useAdminMe", () => ({ useAdminMe: () => me }));
vi.mock("@/components/admin/AdminShellContext", () => ({ useAdminShell: () => ({ adminMe: { role: "admin", userId: adminMeUserId } }) }));
vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminRouteAction: () => ({ allowed: true, loading: false, reason: null }),
}));

import { CommunityReportDecisionPanel } from "@/components/admin/community/reports/CommunityReportDecisionPanel";
import type { CommunityReportAdminRow } from "@/lib/community-feed/admin-community-reports";

const AUTHOR = "44444444-4444-4444-8444-444444444444";
const ROW: CommunityReportAdminRow = {
  id: "r1",
  target_type: "post",
  target_id: "p1",
  reporter_id: "u9",
  reason_type: "spam",
  reason_text: null,
  status: "open",
  admin_memo: null,
  processed_at: null,
  created_at: "2026-12-02T00:00:00Z",
  post_title: "광고",
  post_author_id: AUTHOR,
  author_label: "작성자",
  author_identity: { nickname: "스팸왕", username: "spam" } as never,
  display_target: "post",
  target_found: true,
  target_status: "active",
  same_target_reports: [],
};

let host: HTMLDivElement;
let root: Root;
const calls: Array<{ url: string; method: string; body: unknown }> = [];
let decisionStatus = 200;
let accountStatus: Record<string, unknown> = { key: "active", status: "active", moderationStatus: null, targetRole: null };
let adminMeUserId: string | null = "admin-1";
const both = (key: string) => [translate("ko", key as never), translate("en", key as never)];
const btn = (key: string) => [...document.querySelectorAll("button")].filter((b) => both(key).includes((b.textContent ?? "").trim())).at(-1);
function typeInto(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.length = 0;
  decisionStatus = 200;
  me.permissions = ["reports", "users"];
  accountStatus = { key: "active", status: "active", moderationStatus: null, targetRole: null };
  adminMeUserId = "admin-1";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes("/decision")) {
        return new Response(JSON.stringify(decisionStatus === 200 ? { ok: true, actions: [] } : { ok: false, error: "conflict" }), { status: decisionStatus });
      }
      if (url.includes("/moderation")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      if (url.startsWith("/api/admin/community/members/")) return new Response(JSON.stringify({ ok: true, account: accountStatus }), { status: 200 });
      return new Response(JSON.stringify({ ok: true, row: { ...ROW, status: "resolved" } }), { status: 200 });
    })
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function openResolveAndPickSuspend() {
  await act(async () => root.render(createElement(CommunityReportDecisionPanel, { reportId: "r1", initialRow: ROW })));
  await flush();
  await act(async () => btn("admin_community_rdecision_resolve")!.click());
  await flush();
  await flush();
  const box = document.querySelector("[data-report-suspend-option] input") as HTMLInputElement;
  return box;
}

describe("신고 인정 + 계정 정지 (S1)", () => {
  it("판정 성공 뒤 공통 회원 정지 API 1번(같은 사유) · 회원 이름 재입력(L3)", async () => {
    const box = await openResolveAndPickSuspend();
    expect(box.disabled).toBe(false);
    await act(async () => box.click());
    const reason = [...document.querySelectorAll("textarea")].at(-1) as HTMLTextAreaElement;
    await act(async () => typeInto(reason, "광고 도배 반복"));
    const next = [...document.querySelectorAll("button")].find((b) => ["Next", "다음"].includes((b.textContent ?? "").trim()));
    await act(async () => next!.click());
    const confirm = btn("admin_community_rdecision_resolve_button")!;
    expect(confirm.disabled).toBe(true); // 재입력 전
    const retype = [...document.querySelectorAll("input")].find((i) => i.type !== "checkbox" && i.type !== "radio") as HTMLInputElement;
    await act(async () => typeInto(retype, "스팸왕"));
    await act(async () => btn("admin_community_rdecision_resolve_button")!.click());
    await flush();
    await flush();
    const writes = calls.filter((c) => c.method === "POST");
    expect(writes.map((w) => w.url)).toEqual(["/api/admin/community-reports/r1/decision", `/api/admin/users/${AUTHOR}/moderation`]);
    // 정보 공유 5단계 D7: 정보 공유 화면 계정 조치는 범위(scope=community)를 붙인다
    expect(writes[1].body).toEqual({ action: "suspend", reason: "광고 도배 반복", scope: "community" });
  });

  it("users 권한이 없으면 계정 정지 선택지 비활성", async () => {
    me.permissions = ["reports"];
    const box = await openResolveAndPickSuspend();
    expect(box.disabled).toBe(true);
  });

  it("신고 판정이 409 면 계정 정지를 부르지 않는다", async () => {
    decisionStatus = 409;
    const box = await openResolveAndPickSuspend();
    await act(async () => box.click());
    const reason = [...document.querySelectorAll("textarea")].at(-1) as HTMLTextAreaElement;
    await act(async () => typeInto(reason, "광고 도배 반복"));
    const next = [...document.querySelectorAll("button")].find((b) => ["Next", "다음"].includes((b.textContent ?? "").trim()));
    await act(async () => next!.click());
    const retype = [...document.querySelectorAll("input")].find((i) => i.type !== "checkbox" && i.type !== "radio") as HTMLInputElement;
    await act(async () => typeInto(retype, "스팸왕"));
    await act(async () => btn("admin_community_rdecision_resolve_button")!.click());
    await flush();
    expect(calls.some((c) => c.url.includes("/moderation"))).toBe(false);
  });

  it("신고 대상 계정 상태를 정보 공유 회원 상세 API 로 읽고 공통 판정을 거친다 — 이미 정지·최고 관리자·본인이면 비활성 + 이유", async () => {
    const box = await openResolveAndPickSuspend();
    expect(calls.some((c) => c.url === `/api/admin/community/members/${AUTHOR}?fields=account`)).toBe(true);
    expect(box.disabled).toBe(false);

    for (const [label, setup] of [
      ["이미 정지", () => (accountStatus = { key: "suspended", status: "suspended", moderationStatus: "suspended", targetRole: null })],
      ["최고 관리자", () => (accountStatus = { key: "active", status: "active", moderationStatus: null, targetRole: "super_admin" })],
      ["본인", () => (adminMeUserId = AUTHOR)],
    ] as const) {
      act(() => root.unmount());
      root = createRoot(host);
      accountStatus = { key: "active", status: "active", moderationStatus: null, targetRole: null };
      adminMeUserId = "admin-1";
      setup();
      const b = await openResolveAndPickSuspend();
      expect(b.disabled, label).toBe(true);
      expect(document.querySelector("[data-report-suspend-disabled-reason]"), label).toBeTruthy();
    }
  });
});
